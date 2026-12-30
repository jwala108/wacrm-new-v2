import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { tellAboutAds } from '@/lib/ads/tell';
import { decrypt } from '@/lib/whatsapp/encryption';
import { MetaApiError, sendConversionEvents } from '@/lib/whatsapp/meta-api';
import {
  GOOGLE_CLICK_DAYS,
  GOOGLE_CLICK_WAIT_MS,
  buildCtwaEvent,
  buildFormEvent,
  buildWebEvent,
  clickKind,
  isWithoutAd,
  isEventName,
  isMetaEvent,
  isWithinMetaWindow,
  type ClickKind,
  type HashedPerson,
  type MetaEvent,
  type WebVisitor,
} from './events';
import { nextTry, STALE_PENDING_MS } from './dispatch-rules';
import { askGoogle, googleConnection, sendToGoogle, GoogleError } from './google';

export { isStalePending, STALE_PENDING_MS } from './dispatch-rules';

// ============================================================
// When a contact moves into a lead stage, send the event chosen for that
// stage to the company whose ad brought the lead: Meta (click to WhatsApp,
// lead form, website ad) or Google.
//
// Always called with the service-role client: `capi_events_log` is
// write-protected from PostgREST on purpose, and the caller has already
// authorised the stage change itself.
// ============================================================

export type DispatchOutcome =
  | { result: 'no_event' } //     nothing is chosen for this stage and kind of lead
  | { result: 'disabled' } //     that company is not connected for this account
  | { result: 'skipped_backward' } // moved back to an earlier stage (072 rule)
  | { result: 'skipped_no_clid'; logId: string }
  | { result: 'needs_value' } //  a Purchase waits until it has an amount
  | { result: 'duplicate' } //    already sent (or in flight) for this click
  | { result: 'waiting'; logId: string } // goes to Google, or Google has yet to answer
  | { result: 'sent'; logId: string }
  | { result: 'failed'; logId: string; error: string };

export interface CapiLogRow {
  id: string;
  account_id: string;
  contact_id: string;
  stage_id?: string | null;
  /** Meta: the name that is sent. Google: the name in the CRM's event list. */
  event_name: string;
  ctwa_clid: string | null;
  /** When the ad click behind ctwa_clid arrived (migration 075). */
  click_at?: string | null;
  event_time: string;
  value: number | null;
  currency: string | null;
  status: string;
  attempts: number;
  google_action?: string | null;
  google_request_id?: string | null;
}

const MAX_ERROR_LENGTH = 500;
const MINUTE = 60_000;

/**
 * Atomically take a FAILED (or abandoned pending) row for another send; the
 * timer (`due`) also takes a waiting one, and only what is due.
 * Meta does not dedupe messaging events, so two concurrent retries must
 * not both reach it: the conditional UPDATE lets exactly one caller win.
 * Returns the claimed row, or null when someone else holds it or it was
 * already sent.
 */
export async function claimLoggedEvent(
  db: SupabaseClient,
  id: string,
  patch: Record<string, unknown> = {},
  due = false
): Promise<CapiLogRow | null> {
  const now = new Date();
  const claim = { ...patch, status: 'pending', next_try_at: null, updated_at: now.toISOString() };

  let take = db.from('capi_events_log').update(claim).eq('id', id);
  take = due
    ? take.in('status', ['failed', 'waiting']).lte('next_try_at', now.toISOString())
    : take.eq('status', 'failed');
  const { data: failed } = await take.select('*');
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
 *   auto       lead value → latest open deal → the account's usual amount
 *   lead_value lead value → usual amount
 *   deal       latest open deal → usual amount
 *   fixed      always the usual amount
 * The usual amount (`fixed_value`) may be 0, "count it without an amount".
 * Null when there is none: the Purchase then waits, because Meta would record
 * a sale worth 0 that the once-per-click rule never lets us correct.
 */
async function resolvePurchaseValue(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  leadValue: number | null,
  mode: ValueMode = 'auto',
  fixedValue: number | null = null
): Promise<{ value: number | null; currency: string }> {
  const { data: account } = await db
    .from('accounts')
    .select('default_currency')
    .eq('id', accountId)
    .maybeSingle();
  const accountCurrency =
    (account?.default_currency as string | undefined) ?? 'USD';

  const usual = { value: fixedValue, currency: accountCurrency };

  if (mode === 'fixed') return usual;
  if (mode !== 'deal' && leadValue && leadValue > 0) {
    return { value: leadValue, currency: accountCurrency };
  }
  if (mode === 'lead_value') return usual;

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
  return usual;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** The event of a lead whose click was not one for WhatsApp. */
export async function formOrWebEvent(
  db: SupabaseClient,
  row: Pick<CapiLogRow, 'id' | 'contact_id' | 'event_name' | 'event_time' | 'value' | 'currency'>,
  click: string
) {
  const isWeb = clickKind(click) === 'web';
  const [{ data: contact }, { data: lead }] = await Promise.all([
    db.from('contacts').select('phone, email').eq('id', row.contact_id).maybeSingle(),
    isWeb
      ? db
          .from('form_leads')
          .select('web, leadgen_id')
          .eq('contact_id', row.contact_id)
          .eq(isWithoutAd(click) ? 'leadgen_id' : 'web->>fbc', isWithoutAd(click) ? row.id : click)
          .order('lead_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : { data: null },
  ]);
  const digits = String(contact?.phone ?? '').replace(/\D/g, '');
  const email = String(contact?.email ?? '').trim().toLowerCase();
  const person: HashedPerson = {
    phoneHash: digits ? sha256(digits) : null,
    emailHash: email ? sha256(email) : null,
  };
  const event = {
    ...person,
    eventName: row.event_name,
    eventId: row.id,
    eventTime: new Date(row.event_time),
    value: row.value,
    currency: row.currency,
  };
  return isWeb
    ? buildWebEvent({
        ...event,
        fbc: isWithoutAd(click) ? null : click,
        // The row of the filled-in page has the id of the form, see logWebLead.
        onPage: lead?.leadgen_id === row.id,
        visitor: (lead?.web as WebVisitor | undefined) ?? null,
      })
    : buildFormEvent({ ...event, leadId: click.slice('lead:'.length) });
}

/**
 * Notes the event of a filled-in landing page: the one chosen for the first
 * stage. The row's id is the id of the form, which the page's Pixel sends too,
 * so that Meta counts one lead. Null when nothing goes to Meta: sending is off,
 * no event is chosen, or this click gave a lead already.
 */
export async function logWebLead(
  db: SupabaseClient,
  lead: { id: string; accountId: string; contactId: string; fbc: string; clickAt: string; at: string }
): Promise<CapiLogRow | null> {
  const rules = await loadSendingRules(db, lead.accountId);
  if (!rules?.is_enabled || !rules.dataset_id) return null;
  const { data: stage } = await db
    .from('lead_stages')
    .select('id, web_event')
    .eq('account_id', lead.accountId)
    .eq('is_default', true)
    .maybeSingle();
  if (!stage?.web_event) return null;
  const { data, error } = await db
    .from('capi_events_log')
    .insert({
      id: lead.id,
      account_id: lead.accountId,
      contact_id: lead.contactId,
      stage_id: stage.id,
      event_name: stage.web_event,
      ctwa_clid: lead.fbc,
      click_at: lead.clickAt,
      event_time: lead.at,
    })
    .select('*')
    .single();
  if (error && error.code !== '23505') console.error('[capi] could not write event log:', error.message);
  return (data as CapiLogRow | null) ?? null;
}

/** At most once a day: a broken token would fail every event. */
async function tellAboutFailure(db: SupabaseClient, row: CapiLogRow, message: string) {
  const { data } = await db
    .from('notifications')
    .select('id')
    .eq('account_id', row.account_id)
    .eq('ad_alert', 'event_failed')
    .gt('created_at', new Date(Date.now() - 86_400_000).toISOString())
    .limit(1);
  if ((data ?? []).length > 0) return;
  await tellAboutAds(db, row.account_id, 'event_failed', message);
}

/**
 * Deliver one already-logged event. Used for the first attempt, for the
 * timer and for manual retries. Never throws: every outcome is written to the
 * log row.
 */
export async function deliverLoggedEvent(
  db: SupabaseClient,
  row: CapiLogRow
): Promise<DispatchOutcome> {
  const click = row.ctwa_clid;
  const kind = clickKind(click);
  const save = async (patch: Record<string, unknown>) => {
    const { error } = await db
      .from('capi_events_log')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', row.id);
    if (error) console.error('[capi] could not write event log:', error.message);
  };
  /** `again`: the CRM may try by itself. */
  const fail = async (message: string, fbtraceId: string | null = null, again = true) => {
    const next = again ? nextTry(row, kind === 'google') : null;
    const tell = row.attempts > 0 || !next;
    await save({
      status: 'failed',
      attempts: row.attempts + 1,
      error_message: message,
      fbtrace_id: fbtraceId,
      google_request_id: null,
      next_try_at: next,
    });
    if (tell) {
      await tellAboutFailure(db, row, message).catch((err) => console.error('[capi] telling failed:', err));
    }
    return { result: 'failed', logId: row.id, error: message } as const;
  };
  const wait = async (until: number, patch: Record<string, unknown> = {}) => {
    await save({ status: 'waiting', error_message: null, next_try_at: new Date(until).toISOString(), ...patch });
    return { result: 'waiting', logId: row.id } as const;
  };

  if (!click || !(kind === 'ctwa' ? isMetaEvent(row.event_name) : kind === 'google' || isEventName(row.event_name))) {
    return fail('Event is missing a click id or has an unknown event name', null, false);
  }

  if (kind === 'google') {
    try {
      const clickAt = Date.parse(row.click_at ?? row.event_time);
      if (Date.now() - clickAt > GOOGLE_CLICK_DAYS * 86_400_000) {
        return fail(`The click is older than ${GOOGLE_CLICK_DAYS} days, so Google no longer takes the event`, null, false);
      }
      const connection = await googleConnection(db, row.account_id);
      if (!connection) return fail('Google Ads is not connected');
      if (row.google_request_id) {
        const verdict = await askGoogle(connection, row.google_request_id);
        if (verdict.state === 'refused') return fail(verdict.reason);
        if (verdict.state === 'working') return wait(Date.now() + 60 * 60 * 1000);
        await save({ status: 'sent', error_message: null, next_try_at: null });
        return { result: 'sent', logId: row.id };
      }
      // The list may have the right ID by now.
      const { data: listed } = await db
        .from('ad_events')
        .select('name')
        .eq('account_id', row.account_id)
        .eq('platform', 'google')
        .eq('label', row.event_name)
        .maybeSingle();
      const action = (listed?.name as string | null | undefined) ?? row.google_action;
      if (!action) return fail(`"${row.event_name}" has no conversion ID yet. Add it under Settings, Ad events, Event list.`);
      const ready = clickAt + GOOGLE_CLICK_WAIT_MS;
      if (ready > Date.now()) return wait(ready);

      const { data: contact } = await db.from('contacts').select('phone, email').eq('id', row.contact_id).maybeSingle();
      const requestId = await sendToGoogle(connection, {
        id: row.id,
        click,
        action,
        at: new Date(row.event_time),
        value: row.value,
        currency: row.currency,
        contact: contact ?? {},
      });
      if (!requestId) return fail('Google answered without a request ID, so nothing is known about the event');
      return wait(Date.now() + 30 * 60 * 1000, {
        attempts: row.attempts + 1, google_action: action, google_request_id: requestId,
      });
    } catch (err) {
      // Google counts an event once, whatever happened to the first try. A
      // question that got no answer is asked again.
      const message = (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH);
      if (row.google_request_id && !(err instanceof GoogleError)) return wait(Date.now() + 60 * 60 * 1000);
      return fail(message);
    }
  }

  // Meta rejects the whole request for an event older than 7 days.
  if (!isWithinMetaWindow(new Date(row.event_time))) {
    return fail(
      'Event is older than 7 days — Meta no longer accepts it. Move the lead to the stage again to send a fresh one.',
      null,
      false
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
  if (!wa?.access_token || !(wa.waba_id || kind !== 'ctwa')) {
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
        kind !== 'ctwa'
          ? await formOrWebEvent(db, row, click)
          : buildCtwaEvent({
              eventName: row.event_name as MetaEvent,
              eventId: row.id,
              eventTime: new Date(row.event_time),
              wabaId: wa.waba_id,
              ctwaClid: click,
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
    await save({
      status: 'sent',
      attempts: row.attempts + 1,
      error_message: null,
      fbtrace_id: result.fbtraceId,
      next_try_at: null,
    });
    return { result: 'sent', logId: row.id };
  } catch (err) {
    const { message, fbtraceId } = describeMetaError(err);
    // No answer: a messaging event may have arrived, and Meta would count a
    // second one. The others carry an id that Meta counts once.
    return fail(message, fbtraceId, err instanceof MetaApiError || kind !== 'ctwa');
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

/** Google works without Meta's settings; the amount and the order of stages count for both. */
const NO_META: SendingRules = {
  is_enabled: false, dataset_id: null, value_mode: 'auto', fixed_value: null,
  confirm_before_send: false, skip_backward_moves: true,
};

const STAGE_EVENTS = 'id, is_default, meta_event, meta_event_enabled, form_event, web_event, google_event';
interface StageEvents {
  id: string;
  is_default?: boolean;
  meta_event: string | null;
  meta_event_enabled?: boolean;
  form_event?: string | null;
  web_event?: string | null;
  google_event?: string | null;
}

/** What a stage sends for a lead with this kind of click. `sale`: it carries an amount. */
async function chosenEvent(
  db: SupabaseClient,
  stage: StageEvents,
  kind: ClickKind | null
): Promise<{ name: string; action: string | null; sale: boolean } | null> {
  if (kind === 'google') {
    if (!stage.google_event) return null;
    const { data } = await db.from('ad_events').select('label, name').eq('id', stage.google_event).maybeSingle();
    return data && { name: data.label as string, action: data.name as string | null, sale: stage.meta_event === 'Purchase' };
  }
  const name =
    kind === 'form'
      ? stage.form_event
      : kind === 'web'
        ? stage.web_event
        : stage.meta_event_enabled !== false && isMetaEvent(stage.meta_event)
          ? stage.meta_event
          : null;
  return name ? { name, action: null, sale: name === 'Purchase' } : null;
}

async function isConnected(db: SupabaseClient, accountId: string, kind: ClickKind | null, rules: SendingRules) {
  return kind === 'google'
    ? (await googleConnection(db, accountId).catch(() => null)) !== null
    : rules.is_enabled && rules.dataset_id !== null;
}

async function isBackwardMove(
  db: SupabaseClient,
  accountId: string,
  fromStageId: string,
  toStageId: string
): Promise<boolean> {
  const { data } = await db
    .from('lead_stages')
    .select('id, position, kind, meta_event, is_default')
    .eq('account_id', accountId)
    .in('id', [fromStageId, toStageId]);
  const rows = (data ?? []) as { id: string; position: number; kind?: string; meta_event?: string | null; is_default?: boolean }[];
  const from = rows.find((r) => r.id === fromStageId);
  const to = rows.find((r) => r.id === toStageId);
  // Lost or Junk stands behind the others in the list, but a lead that comes
  // back from there moves on.
  if (from?.kind === 'closed' && from.meta_event !== 'Purchase' && !to?.is_default) return false;
  return Boolean(from && to && Number(to.position) < Number(from.position));
}

/**
 * The event a move into `stageId` WOULD send, without sending or logging
 * anything, plus whether the account wants agents to confirm it first.
 * Null when nothing would be sent (no event chosen, not connected, organic
 * lead, backward move). Duplicates are not checked: that happens at send.
 * `needsValue`: the event is a sale that will wait for its amount.
 * `earlier`: events of stages a form lead jumped over, which go along; then
 * `event` can be null, for a stage without one of its own.
 * Pass `leadValue` when it is about to change along with the stage.
 */
export async function previewLeadStageEvent(
  input: DispatchInput & { leadValue?: number | null }
): Promise<{ event: string | null; earlier: string[]; sale: boolean; confirm: boolean; needsValue: boolean } | null> {
  const { db, accountId, contactId, stageId, previousStageId, force, leadValue } = input;
  const [{ data: stage }, { data: contact }] = await Promise.all([
    db.from('lead_stages').select(STAGE_EVENTS).eq('id', stageId).eq('account_id', accountId).maybeSingle(),
    db.from('contacts').select('ctwa_clid, lead_value').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
  ]);
  const kind = clickKind(contact?.ctwa_clid);
  if (!stage || !contact || !kind) return null;
  const event = await chosenEvent(db, stage as StageEvents, kind);
  if (!event && kind !== 'form') return null;

  const rules = (await loadSendingRules(db, accountId)) ?? NO_META;
  if (!(await isConnected(db, accountId, kind, rules))) return null;

  if (
    !force &&
    rules.skip_backward_moves &&
    previousStageId &&
    (await isBackwardMove(db, accountId, previousStageId, stageId))
  ) {
    return null;
  }

  let earlier: string[] = [];
  if (kind === 'form') {
    const [stages, { data: logged }] = await Promise.all([
      stagesOnTheWay(db, accountId, stage as StageEvents),
      db.from('capi_events_log').select('event_name')
        .eq('account_id', accountId).eq('contact_id', contactId).eq('ctwa_clid', contact.ctwa_clid),
    ]);
    const gone = new Set((logged ?? []).map((l) => l.event_name));
    earlier = [...new Set(stages.map((s) => s.form_event as string))].filter((name) => !gone.has(name));
  }
  if (!event && earlier.length === 0) return null;

  let needsValue = false;
  if (event?.sale) {
    const amount = leadValue === undefined ? contact.lead_value : leadValue;
    const { value } = await resolvePurchaseValue(
      db,
      accountId,
      contactId,
      amount == null ? null : Number(amount),
      rules.value_mode,
      rules.fixed_value
    );
    needsValue = value === null;
  }
  return { event: event?.name ?? null, earlier, sale: event?.sale ?? false, confirm: rules.confirm_before_send, needsValue };
}

/**
 * True when a sale (`event`) already went out (or is on its way) for the
 * contact, so correcting the amount later must not report a second sale.
 */
export async function hasSentPurchase(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  event = 'Purchase'
): Promise<boolean> {
  const { data, error } = await db
    .from('capi_events_log')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('event_name', event)
    .in('status', ['sent', 'pending', 'waiting'])
    .limit(1);
  // When unsure, don't risk counting a sale twice.
  return Boolean(error) || (data ?? []).length > 0;
}

/**
 * A new lead stands in the first stage without anybody moving it there.
 * Somebody who is further along stays as reported, but Meta counts every
 * filled-in form as a lead of its own and wants to hear of each one.
 */
export async function dispatchFirstStage(db: SupabaseClient, accountId: string, contactId: string): Promise<void> {
  const { data: stage } = await db
    .from('lead_stages').select('id').eq('account_id', accountId).eq('is_default', true).maybeSingle();
  if (!stage) return;
  const { data: contact } = await db
    .from('contacts').select('ctwa_clid, lead_stage_id').eq('id', contactId).maybeSingle();
  const kind = clickKind(contact?.ctwa_clid);
  if (!kind || (kind !== 'form' && contact?.lead_stage_id !== stage.id)) return;
  await dispatchLeadStageEvent({ db, accountId, contactId, stageId: stage.id });
}

/**
 * Meta's goal for lead forms learns from every stage, so those a lead jumped
 * over count as reached too. A closed stage (Lost, Junk) says nothing about
 * the ones before it, except that the lead came in.
 */
async function stagesOnTheWay(db: SupabaseClient, accountId: string, to: StageEvents): Promise<StageEvents[]> {
  const { data } = await db
    .from('lead_stages')
    .select(`${STAGE_EVENTS}, position, kind`)
    .eq('account_id', accountId)
    .order('position');
  const all = (data ?? []) as (StageEvents & { position: number; kind?: string })[];
  const target = all.find((s) => s.id === to.id);
  if (!target) return [];
  // An end stage with a sale (Customer) was reached through the others.
  const lost = target.kind === 'closed' && target.meta_event !== 'Purchase';
  return all.filter((s) =>
    s.id !== to.id && s.form_event && s.form_event !== to.form_event &&
    (s.is_default || (!lost && s.kind !== 'closed' && Number(s.position) < Number(target.position))));
}

/** Entry point: a contact just moved into `stageId`. */
export async function dispatchLeadStageEvent(
  input: DispatchInput
): Promise<DispatchOutcome> {
  const { db, accountId, contactId, stageId, previousStageId, force } = input;

  const [{ data: stage }, { data: contact }] = await Promise.all([
    db.from('lead_stages').select(STAGE_EVENTS).eq('id', stageId).eq('account_id', accountId).maybeSingle(),
    db
      .from('contacts')
      .select('ctwa_clid, ctwa_clid_at, lead_value')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle(),
  ]);
  if (!stage || !contact) return { result: 'no_event' };
  const kind = clickKind(contact.ctwa_clid);
  const event = await chosenEvent(db, stage as StageEvents, kind);
  if (!event && kind !== 'form') return { result: 'no_event' };

  const rules = (await loadSendingRules(db, accountId)) ?? NO_META;
  if (!(await isConnected(db, accountId, kind, rules))) return { result: event ? 'disabled' : 'no_event' };

  if (
    !force &&
    rules.skip_backward_moves &&
    previousStageId &&
    previousStageId !== stageId &&
    (await isBackwardMove(db, accountId, previousStageId, stageId))
  ) {
    return { result: 'skipped_backward' };
  }

  const lead = { db, accountId, contactId, contact, rules };
  if (kind === 'form') {
    for (const earlier of await stagesOnTheWay(db, accountId, stage as StageEvents)) {
      const missed = await chosenEvent(db, earlier, kind);
      if (missed) await sendStageEvent(lead, earlier.id, missed);
    }
  }
  return event ? sendStageEvent(lead, stageId, event) : { result: 'no_event' };
}

/** Logs and sends one event of a lead, once for each click. */
async function sendStageEvent(
  { db, accountId, contactId, contact, rules }: {
    db: SupabaseClient;
    accountId: string;
    contactId: string;
    contact: { ctwa_clid: string | null; ctwa_clid_at?: string | null; lead_value: number | string | null };
    rules: SendingRules;
  },
  stageId: string,
  event: { name: string; action: string | null; sale: boolean }
): Promise<DispatchOutcome> {
  // Organic lead (didn't come from an ad): record that we looked, send nothing.
  if (!contact.ctwa_clid) {
    const { data: skipped } = await db
      .from('capi_events_log')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        stage_id: stageId,
        event_name: event.name,
        status: 'skipped_no_clid',
      })
      .select('id')
      .single();
    return { result: 'skipped_no_clid', logId: skipped?.id ?? '' };
  }

  let value: number | null = null;
  let currency: string | null = null;
  if (event.sale) {
    const resolved = await resolvePurchaseValue(
      db,
      accountId,
      contactId,
      contact.lead_value === null ? null : Number(contact.lead_value),
      rules.value_mode,
      rules.fixed_value
    );
    if (resolved.value === null) {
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
      event_name: event.name,
      ctwa_clid: contact.ctwa_clid,
      click_at: contact.ctwa_clid_at ?? null,
      google_action: event.action,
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
      .eq('event_name', event.name)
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

/**
 * The events of leads that were moved without anybody pressing a button:
 * our message contained the link of a stage, or the app stopped right after
 * the AI moved one (migration 195). Sending twice is prevented by the log.
 */
export async function runDueMoves(db: SupabaseClient, until: number): Promise<void> {
  const now = Date.now();
  const { data, error } = await db
    .from('ai_stage_suggestions')
    .update({ event_due_at: new Date(now + 10 * MINUTE).toISOString() })
    .lte('event_due_at', new Date(now).toISOString())
    .eq('status', 'applied')
    .gte('resolved_at', new Date(now - 7 * 24 * 60 * MINUTE).toISOString())
    .select('id, account_id, contact_id, stage_id, previous_stage_id');
  if (error) throw new Error(error.message);
  for (const move of data ?? []) {
    if (Date.now() > until) break;
    try {
      const outcome = await dispatchLeadStageEvent({
        db,
        accountId: move.account_id,
        contactId: move.contact_id,
        stageId: move.stage_id,
        previousStageId: move.previous_stage_id,
      });
      // Without a log row nothing else would try it again.
      if (outcome.result === 'failed' && !outcome.logId) continue;
      await db.from('ai_stage_suggestions').update({ event_due_at: null }).eq('id', move.id);
    } catch (err) {
      console.error('[capi] the event of a move failed:', err);
    }
  }
}

/** What the timer does: events that are due, and sends that died half way. */
export async function runDueEvents(db: SupabaseClient, until: number): Promise<number> {
  const now = new Date();
  const [{ data: due, error }, { data: stale, error: staleError }] = await Promise.all([
    db.from('capi_events_log').select('id').lte('next_try_at', now.toISOString()).order('next_try_at').limit(200),
    db
      .from('capi_events_log')
      .select('id, ctwa_clid')
      .eq('status', 'pending')
      .lt('updated_at', new Date(now.getTime() - STALE_PENDING_MS).toISOString())
      .limit(200),
  ]);
  if (error ?? staleError) throw new Error((error ?? staleError)!.message);
  let done = 0;
  for (const row of [...(due ?? []), ...(stale ?? [])] as { id: string; ctwa_clid?: string | null }[]) {
    if (Date.now() > until) break;
    if (clickKind(row.ctwa_clid) === 'ctwa') {
      // It may have reached Meta, which would count a second one.
      await db
        .from('capi_events_log')
        .update({ status: 'failed', error_message: 'Sending was interrupted. Meta may have it already: look there before you send it again.', updated_at: now.toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending');
      done++;
      continue;
    }
    const claimed = await claimLoggedEvent(db, row.id, {}, true);
    if (claimed) {
      await deliverLoggedEvent(db, claimed);
      done++;
    }
  }
  return done;
}
