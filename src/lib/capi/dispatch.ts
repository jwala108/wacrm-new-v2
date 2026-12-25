import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt } from '@/lib/whatsapp/encryption';
import { MetaApiError, sendConversionEvents } from '@/lib/whatsapp/meta-api';
import {
  buildCtwaEvent,
  buildWebEvent,
  isMetaEvent,
  isWebClick,
  isWithinMetaWindow,
  type MetaEvent,
  type WebVisitor,
} from './events';
import { STALE_PENDING_MS } from './dispatch-rules';

export { isStalePending, STALE_PENDING_MS } from './dispatch-rules';

// ============================================================
// Send a click-to-WhatsApp conversion to Meta when a contact moves
// into a lead stage that is mapped to an event.
//
// Always called with the service-role client: `capi_events_log` is
// write-protected from PostgREST on purpose, and the caller has already
// authorised the stage change itself.
// ============================================================

export type DispatchOutcome =
  | { result: 'no_event' } //     stage has no Meta event → nothing to do
  | { result: 'disabled' } //     CAPI off / not configured for this account
  | { result: 'skipped_backward' } // moved back to an earlier stage (072 rule)
  | { result: 'skipped_no_clid'; logId: string }
  | { result: 'needs_value' } //  a Purchase waits until it has an amount
  | { result: 'duplicate' } //    already sent (or in flight) for this click
  | { result: 'sent'; logId: string }
  | { result: 'failed'; logId: string; error: string };

export interface CapiLogRow {
  id: string;
  account_id: string;
  contact_id: string;
  event_name: string;
  ctwa_clid: string | null;
  /** When the ad click behind ctwa_clid arrived (migration 075). */
  click_at?: string | null;
  event_time: string;
  value: number | null;
  currency: string | null;
  status: string;
  attempts: number;
}

const MAX_ERROR_LENGTH = 500;

/**
 * Atomically take a FAILED (or abandoned pending) row for another send.
 * Meta does not dedupe messaging events, so two concurrent retries must
 * not both reach it: the conditional UPDATE lets exactly one caller win.
 * Returns the claimed row, or null when someone else holds it or it was
 * already sent.
 */
export async function claimLoggedEvent(
  db: SupabaseClient,
  id: string,
  patch: Record<string, unknown> = {}
): Promise<CapiLogRow | null> {
  const now = new Date();
  const claim = { ...patch, status: 'pending', updated_at: now.toISOString() };

  const { data: failed } = await db
    .from('capi_events_log')
    .update(claim)
    .eq('id', id)
    .eq('status', 'failed')
    .select('*');
  if (Array.isArray(failed) && failed[0]) return failed[0] as CapiLogRow;

  const { data: stale } = await db
    .from('capi_events_log')
    .update(claim)
    .eq('id', id)
    .eq('status', 'pending')
    .lt('updated_at', new Date(now.getTime() - STALE_PENDING_MS).toISOString())
    .select('*');
  if (Array.isArray(stale) && stale[0]) return stale[0] as CapiLogRow;

  return null;
}

export function describeMetaError(err: unknown): {
  message: string;
  fbtraceId: string | null;
} {
  if (err instanceof MetaApiError) {
    const base = err.details ? `${err.message} — ${err.details}` : err.message;
    const hint =
      err.code === 190
        ? ' (the WhatsApp access token is invalid or expired)'
        : err.code === 10 || err.code === 200
          ? ' (the token lacks the whatsapp_business_manage_events permission, or the dataset is not linked to this WABA)'
          : '';
    return {
      message: `[${err.code ?? err.httpStatus}] ${base}${hint}`.slice(
        0,
        MAX_ERROR_LENGTH
      ),
      fbtraceId: err.fbtraceId,
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { message: message.slice(0, MAX_ERROR_LENGTH), fbtraceId: null };
}

export type ValueMode = 'auto' | 'lead_value' | 'deal' | 'fixed';

export function asValueMode(value: unknown): ValueMode {
  return value === 'lead_value' || value === 'deal' || value === 'fixed' ? value : 'auto';
}

/**
 * Value + currency for a Purchase, by the account's value mode:
 *   auto       lead value → latest open deal → 0
 *   lead_value lead value → 0
 *   deal       latest open deal → 0
 *   fixed      the configured fixed value
 */
async function resolvePurchaseValue(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  leadValue: number | null,
  mode: ValueMode = 'auto',
  fixedValue: number | null = null
): Promise<{ value: number; currency: string }> {
  const { data: account } = await db
    .from('accounts')
    .select('default_currency')
    .eq('id', accountId)
    .maybeSingle();
  const accountCurrency =
    (account?.default_currency as string | undefined) ?? 'USD';

  if (mode === 'fixed') {
    return { value: fixedValue && fixedValue > 0 ? fixedValue : 0, currency: accountCurrency };
  }
  if (mode !== 'deal' && leadValue && leadValue > 0) {
    return { value: leadValue, currency: accountCurrency };
  }
  if (mode === 'lead_value') {
    return { value: 0, currency: accountCurrency };
  }

  const { data: deal } = await db
    .from('deals')
    .select('value, currency')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .neq('status', 'lost')
    .gt('value', 0)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (deal) {
    return {
      value: Number(deal.value),
      currency: (deal.currency as string | null) ?? accountCurrency,
    };
  }
  return { value: 0, currency: accountCurrency };
}

/** The event of somebody who came through a landing page. */
async function webEvent(db: SupabaseClient, row: CapiLogRow, fbc: string) {
  const [{ data: contact }, { data: lead }] = await Promise.all([
    db.from('contacts').select('phone').eq('id', row.contact_id).maybeSingle(),
    db
      .from('form_leads')
      .select('web')
      .eq('contact_id', row.contact_id)
      .eq('web->>fbc', fbc)
      .order('lead_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const digits = String(contact?.phone ?? '').replace(/\D/g, '');
  return buildWebEvent({
    eventName: row.event_name as MetaEvent | 'Lead',
    eventId: row.id,
    eventTime: new Date(row.event_time),
    fbc,
    phoneHash: digits ? createHash('sha256').update(digits).digest('hex') : null,
    visitor: (lead?.web as WebVisitor | undefined) ?? null,
    value: row.value,
    currency: row.currency,
  });
}

/**
 * Notes the "Lead" event of a filled-in landing page. The row's id is the id
 * of the form, which the page's Pixel sends too, so that Meta counts one lead.
 * Null when nothing goes to Meta: sending is off, or this click gave a lead
 * already.
 */
export async function logWebLead(
  db: SupabaseClient,
  lead: { id: string; accountId: string; contactId: string; fbc: string; clickAt: string; at: string }
): Promise<CapiLogRow | null> {
  const rules = await loadSendingRules(db, lead.accountId);
  if (!rules?.is_enabled || !rules.dataset_id) return null;
  const { data, error } = await db
    .from('capi_events_log')
    .insert({
      id: lead.id,
      account_id: lead.accountId,
      contact_id: lead.contactId,
      event_name: 'Lead',
      ctwa_clid: lead.fbc,
      click_at: lead.clickAt,
      event_time: lead.at,
    })
    .select('*')
    .single();
  if (error && error.code !== '23505') console.error('[capi] could not write event log:', error.message);
  return (data as CapiLogRow | null) ?? null;
}

/**
 * Deliver one already-logged event. Used for the first attempt and for
 * manual retries. Never throws: every outcome is written to the log row.
 */
export async function deliverLoggedEvent(
  db: SupabaseClient,
  row: CapiLogRow
): Promise<DispatchOutcome> {
  const fail = async (message: string, fbtraceId: string | null = null) => {
    await db
      .from('capi_events_log')
      .update({
        status: 'failed',
        attempts: row.attempts + 1,
        error_message: message,
        fbtrace_id: fbtraceId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    return { result: 'failed', logId: row.id, error: message } as const;
  };

  const isWeb = isWebClick(row.ctwa_clid);
  if (!row.ctwa_clid || !(isMetaEvent(row.event_name) || (isWeb && row.event_name === 'Lead'))) {
    return fail('Event is missing a click id or has an unknown event name');
  }

  // Meta rejects the whole request for an event older than 7 days.
  if (!isWithinMetaWindow(new Date(row.event_time))) {
    return fail(
      'Event is older than 7 days — Meta no longer accepts it. Move the lead to the stage again to send a fresh one.'
    );
  }

  const [{ data: capi }, { data: wa }] = await Promise.all([
    db
      .from('meta_capi_config')
      .select('dataset_id, is_enabled, test_event_code')
      .eq('account_id', row.account_id)
      .maybeSingle(),
    db
      .from('whatsapp_config')
      .select('access_token, waba_id')
      .eq('account_id', row.account_id)
      .maybeSingle(),
  ]);

  if (!capi?.is_enabled || !capi.dataset_id) {
    return fail('Meta Conversions is switched off or has no dataset ID');
  }
  if (!wa?.access_token || !(wa.waba_id || isWeb)) {
    return fail(
      'WhatsApp is not fully configured (missing access token or WABA ID)'
    );
  }

  let accessToken: string;
  try {
    accessToken = decrypt(wa.access_token);
  } catch {
    return fail('The stored WhatsApp access token cannot be decrypted');
  }

  try {
    const result = await sendConversionEvents({
      datasetId: capi.dataset_id,
      accessToken,
      testEventCode: capi.test_event_code,
      events: [
        isWeb
          ? await webEvent(db, row, row.ctwa_clid)
          : buildCtwaEvent({
              eventName: row.event_name as MetaEvent,
              eventId: row.id,
              eventTime: new Date(row.event_time),
              wabaId: wa.waba_id,
              ctwaClid: row.ctwa_clid,
              value: row.value,
              currency: row.currency,
            }),
      ],
    });
    // A 200 with nothing received means Meta dropped the event.
    if (result.eventsReceived < 1) {
      return fail(
        'Meta answered but received 0 events, so nothing was recorded',
        result.fbtraceId
      );
    }
    await db
      .from('capi_events_log')
      .update({
        status: 'sent',
        attempts: row.attempts + 1,
        error_message: null,
        fbtrace_id: result.fbtraceId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    return { result: 'sent', logId: row.id };
  } catch (err) {
    const { message, fbtraceId } = describeMetaError(err);
    return fail(message, fbtraceId);
  }
}

export interface DispatchInput {
  db: SupabaseClient;
  accountId: string;
  contactId: string;
  stageId: string;
  /** Stage the contact was in before; enables the backward-move rule. */
  previousStageId?: string | null;
  /** Bulk "Send to Meta": send for the current stage regardless of direction. */
  force?: boolean;
}

/**
 * A Purchase without an amount is not sent: Meta would record a sale worth
 * 0, and the once-per-click rule means it could never be corrected. A fixed
 * amount is the account's own choice, so 0 is respected there.
 */
function lacksPurchaseValue(event: MetaEvent, value: number, mode: ValueMode): boolean {
  return event === 'Purchase' && mode !== 'fixed' && value <= 0;
}

interface SendingRules {
  is_enabled: boolean;
  dataset_id: string | null;
  value_mode: ValueMode;
  fixed_value: number | null;
  confirm_before_send: boolean;
  skip_backward_moves: boolean;
}

async function loadSendingRules(
  db: SupabaseClient,
  accountId: string
): Promise<SendingRules | null> {
  const { data } = await db
    .from('meta_capi_config')
    .select('is_enabled, dataset_id, value_mode, fixed_value, confirm_before_send, skip_backward_moves')
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data) return null;
  return {
    is_enabled: Boolean(data.is_enabled),
    dataset_id: (data.dataset_id as string | null) ?? null,
    value_mode: asValueMode(data.value_mode),
    fixed_value: data.fixed_value == null ? null : Number(data.fixed_value),
    confirm_before_send: data.confirm_before_send === true,
    // Default on, matching the column default.
    skip_backward_moves: data.skip_backward_moves !== false,
  };
}

async function isBackwardMove(
  db: SupabaseClient,
  accountId: string,
  fromStageId: string,
  toStageId: string
): Promise<boolean> {
  const { data } = await db
    .from('lead_stages')
    .select('id, position')
    .eq('account_id', accountId)
    .in('id', [fromStageId, toStageId]);
  const rows = (data ?? []) as { id: string; position: number }[];
  const from = rows.find((r) => r.id === fromStageId);
  const to = rows.find((r) => r.id === toStageId);
  return Boolean(from && to && Number(to.position) < Number(from.position));
}

/**
 * The event a move into `stageId` WOULD send, without sending or logging
 * anything, plus whether the account wants agents to confirm it first.
 * Null when nothing would go to Meta (unmapped stage, CAPI off, organic
 * lead, backward move). Duplicates are not checked: that happens at send.
 * `needsValue`: the event is a Purchase that will wait for its amount.
 * Pass `leadValue` when it is about to change along with the stage.
 */
export async function previewLeadStageEvent(
  input: DispatchInput & { leadValue?: number | null }
): Promise<{ event: MetaEvent; confirm: boolean; needsValue: boolean } | null> {
  const { db, accountId, contactId, stageId, previousStageId, force, leadValue } = input;
  const { data: stage } = await db
    .from('lead_stages')
    .select('id, meta_event, meta_event_enabled')
    .eq('id', stageId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!stage || !isMetaEvent(stage.meta_event) || stage.meta_event_enabled === false) return null;

  const rules = await loadSendingRules(db, accountId);
  if (!rules?.is_enabled || !rules.dataset_id) return null;

  const { data: contact } = await db
    .from('contacts')
    .select('ctwa_clid, lead_value')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!contact?.ctwa_clid) return null;

  if (
    !force &&
    rules.skip_backward_moves &&
    previousStageId &&
    (await isBackwardMove(db, accountId, previousStageId, stageId))
  ) {
    return null;
  }

  let needsValue = false;
  if (stage.meta_event === 'Purchase') {
    const amount = leadValue === undefined ? contact.lead_value : leadValue;
    const { value } = await resolvePurchaseValue(
      db,
      accountId,
      contactId,
      amount == null ? null : Number(amount),
      rules.value_mode,
      rules.fixed_value
    );
    needsValue = lacksPurchaseValue(stage.meta_event, value, rules.value_mode);
  }
  return { event: stage.meta_event, confirm: rules.confirm_before_send, needsValue };
}

/**
 * True when a Purchase already went out (or is on its way) for the contact,
 * so correcting the amount later must not report a second sale.
 */
export async function hasSentPurchase(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('capi_events_log')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('event_name', 'Purchase')
    .in('status', ['sent', 'pending'])
    .limit(1);
  // When unsure, don't risk counting a sale twice.
  return Boolean(error) || (data ?? []).length > 0;
}

/** Entry point: a contact just moved into `stageId`. */
export async function dispatchLeadStageEvent(
  input: DispatchInput
): Promise<DispatchOutcome> {
  const { db, accountId, contactId, stageId, previousStageId, force } = input;

  const { data: stage } = await db
    .from('lead_stages')
    .select('id, meta_event, meta_event_enabled')
    .eq('id', stageId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!stage || !isMetaEvent(stage.meta_event) || stage.meta_event_enabled === false) {
    return { result: 'no_event' };
  }
  const eventName = stage.meta_event;

  const capi = await loadSendingRules(db, accountId);
  if (!capi?.is_enabled || !capi.dataset_id) return { result: 'disabled' };

  if (
    !force &&
    capi.skip_backward_moves &&
    previousStageId &&
    previousStageId !== stageId &&
    (await isBackwardMove(db, accountId, previousStageId, stageId))
  ) {
    return { result: 'skipped_backward' };
  }

  const { data: contact } = await db
    .from('contacts')
    .select('ctwa_clid, ctwa_clid_at, lead_value')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!contact) return { result: 'no_event' };

  // Organic lead (didn't come from an ad): record that we looked, send nothing.
  if (!contact.ctwa_clid) {
    const { data: skipped } = await db
      .from('capi_events_log')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        stage_id: stageId,
        event_name: eventName,
        status: 'skipped_no_clid',
      })
      .select('id')
      .single();
    return { result: 'skipped_no_clid', logId: skipped?.id ?? '' };
  }

  let value: number | null = null;
  let currency: string | null = null;
  if (eventName === 'Purchase') {
    const resolved = await resolvePurchaseValue(
      db,
      accountId,
      contactId,
      contact.lead_value === null ? null : Number(contact.lead_value),
      capi.value_mode,
      capi.fixed_value
    );
    if (lacksPurchaseValue(eventName, resolved.value, capi.value_mode)) {
      return { result: 'needs_value' };
    }
    value = resolved.value;
    currency = resolved.currency;
  }

  // Claim the (contact, event, click) slot. A unique violation means this
  // click already produced this event.
  const { data: inserted, error: insertError } = await db
    .from('capi_events_log')
    .insert({
      account_id: accountId,
      contact_id: contactId,
      stage_id: stageId,
      event_name: eventName,
      ctwa_clid: contact.ctwa_clid,
      click_at: contact.ctwa_clid_at ?? null,
      value,
      currency,
    })
    .select('*')
    .single();

  if (insertError) {
    if (insertError.code !== '23505') {
      console.error('[capi] could not write event log:', insertError.message);
      return { result: 'failed', logId: '', error: insertError.message };
    }
    // Already there. Only a FAILED (or abandoned pending) row is worth
    // another go, and only the caller that claims it sends it.
    const { data: existing } = await db
      .from('capi_events_log')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('event_name', eventName)
      .eq('ctwa_clid', contact.ctwa_clid)
      .maybeSingle();
    if (!existing) return { result: 'duplicate' };
    const claimed = await claimLoggedEvent(db, existing.id as string, {
      event_time: new Date().toISOString(),
      click_at: contact.ctwa_clid_at ?? null,
      value,
      currency,
    });
    if (!claimed) return { result: 'duplicate' };
    return deliverLoggedEvent(db, claimed);
  }

  return deliverLoggedEvent(db, inserted as CapiLogRow);
}
