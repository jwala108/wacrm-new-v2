'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronDown, Loader2 } from 'lucide-react';

import { TickDisc, useEventText } from '@/components/contacts/event-tick';
import { Act, PanelNote, PanelRow } from '@/components/leads/panel-parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { canSendMessages } from '@/lib/auth/roles';
import { putLeadStage } from '@/lib/capi/client';
import { isStalePending } from '@/lib/capi/dispatch-rules';
import { stageChoice } from '@/lib/capi/ad-events';
import { clickKind, clickWindowDaysLeft, isWithinClickWindow, type ClickKind } from '@/lib/capi/events';
import { CLOSED_REASONS, type ClosedReason } from '@/lib/contacts/closed-reason';
import type { CapiEventLog, LeadStage } from '@/types';

type StageRow = LeadStage & { google: { label: string } | null };

interface ContactLeadState {
  lead_stage_id: string | null;
  lead_value: number | null;
  ctwa_clid: string | null;
  ctwa_clid_at: string | null;
  closed_reason: ClosedReason | null;
  /** The reason given on the "Not messaged" list. */
  cleared_why: ClosedReason | null;
}

/**
 * The lead's stage in the panel. Changing it goes through
 * PUT /api/contacts/[id]/lead-stage, which also fires the mapped Meta or
 * Google event; the line below tells what happened to that event.
 */
export function LeadStageControl({ contactId, version, onChanged }: {
  contactId: string;
  /** Load again when it changes. */
  version: number;
  onChanged: () => void;
}) {
  const t = useTranslations('LeadStages');
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canSendMessages(accountRole) : false;

  const [stages, setStages] = useState<StageRow[]>([]);
  const [state, setState] = useState<ContactLeadState | null>(null);
  const [events, setEvents] = useState<CapiEventLog[]>([]);
  const [busy, setBusy] = useState(false);
  // The server's last word on whether a Purchase waits for its amount.
  const [held, setHeld] = useState<{ contactId: string; needsValue: boolean } | null>(null);
  const [choosing, setChoosing] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [stagesRes, contactRes, eventRes] = await Promise.all([
      supabase.from('lead_stages').select('*, google:ad_events(label)').order('position'),
      supabase
        .from('contacts')
        .select('lead_stage_id, lead_value, ctwa_clid, ctwa_clid_at, closed_reason, cleared_why')
        .eq('id', contactId)
        .maybeSingle(),
      supabase
        .from('capi_events_log')
        .select('*')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);
    setStages((stagesRes.data as StageRow[] | null) ?? []);
    setState(contactRes.data as ContactLeadState | null);
    setEvents((eventRes.data as CapiEventLog[] | null) ?? []);
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  // The event is sent in the background, so re-check shortly after a change.
  const reloadSoon = useCallback(() => {
    setTimeout(load, 2500);
  }, [load]);

  const selected = stages.find((s) => s.id === state?.lead_stage_id) ?? null;
  const lastEvent = events[0] ?? null;
  const kind = clickKind(state?.ctwa_clid);
  const toGoogle = kind === 'google';
  // What entering the chosen stage sends for a lead like this one.
  const stageEvent = selected && kind ? (toGoogle ? selected.google?.label : stageChoice(selected, kind)) || null : null;
  const isSale = toGoogle ? selected?.meta_event === 'Purchase' : stageEvent === 'Purchase';

  // Before any change here, the saved data tells: an ad lead in a Purchase
  // stage with no amount and no Purchase logged.
  const purchaseHeld =
    isSale &&
    stageEvent !== null &&
    (held?.contactId === contactId
      ? held.needsValue
      : !state?.lead_value && !events.some((e) => e.event_name === stageEvent));

  async function put(
    body: { stage_id?: string; lead_value?: number | null },
    failMessage: string
  ) {
    setBusy(true);
    try {
      const result = await putLeadStage(contactId, body, {
        confirmText: (event) => t('confirmSend', { event }),
        failMessage,
      });
      if (result === 'cancelled') return false;
      setHeld({ contactId, needsValue: result === 'needs_value' });
      await load();
      reloadSoon();
      onChanged();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : failMessage);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveValue(draft: string) {
    const trimmed = draft.trim();
    const next = trimmed === '' ? null : Number(trimmed);
    if (next !== null && (!Number.isFinite(next) || next < 0)) {
      toast.error(t('valueInvalid'));
      return;
    }
    if (next === (state?.lead_value ?? null)) return;
    if (await put({ lead_value: next }, t('changeFailed'))) {
      toast.success(t('valueSaved'));
    }
  }

  async function saveReason(reason: ClosedReason) {
    setBusy(true);
    const { error } = await createClient().from('contacts').update({ closed_reason: reason }).eq('id', contactId);
    if (error) toast.error(t('changeFailed'));
    else setChoosing(false);
    await load();
    setBusy(false);
    onChanged();
  }

  async function retry(eventId: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/capi/events/${eventId}/retry`, {
        method: 'POST',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (res.ok && json.ok) toast.success(t('retryOk'));
      else toast.error(json.error ?? t('retryFailed'));
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (stages.length === 0) return null;

  const reason = state?.closed_reason ?? state?.cleared_why ?? null;
  const lost = selected?.kind === 'closed' && selected.meta_event !== 'Purchase';
  return (
    <PanelRow label={t('row')} data-testid="lead-stage-control">
      <div className="relative -ml-2 flex min-h-10 items-center">
        <span
          aria-hidden
          className="pointer-events-none absolute left-2 size-2.5 rounded-full"
          style={{ backgroundColor: selected?.color ?? '#9ca3af' }}
        />
        <select
          aria-label={t('label')}
          title={stageEvent ? t('sendsEvent', { event: stageEvent, to: toGoogle ? 'Google' : 'Meta' }) : undefined}
          value={state?.lead_stage_id ?? ''}
          disabled={!canEdit || busy || !state}
          onChange={(e) => {
            setChoosing(false);
            if (e.target.value) void put({ stage_id: e.target.value }, t('changeFailed'));
          }}
          className="h-9 w-full max-lg:h-11 max-lg:text-base cursor-pointer appearance-none truncate rounded-lg bg-transparent pr-8 pl-6.5 text-sm font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent [&_option]:bg-popover"
        >
          {state?.lead_stage_id ? null : <option value="">–</option>}
          {(['open', 'closed'] as const).map((kind) => {
            const group = stages.filter((s) => (s.kind === 'closed') === (kind === 'closed'));
            return group.length ? (
              <optgroup key={kind} label={t(`${kind}Stages`)}>
                {group.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ) : null;
          })}
        </select>
        {busy ? (
          <Loader2 className="absolute right-2 size-4 animate-spin text-muted-foreground" />
        ) : canEdit ? (
          <ChevronDown aria-hidden className="pointer-events-none absolute right-2 size-4 text-muted-foreground" />
        ) : null}
      </div>

      {selected?.meta_event === 'Purchase' ? (
        <AmountField key={String(state?.lead_value)} saved={state?.lead_value ?? null} disabled={!canEdit || busy} onSave={saveValue} />
      ) : null}
      {purchaseHeld ? (
        <PanelNote className="mt-0 text-amber-700 dark:text-amber-400" title={t('amountMissing', { count: 1 })}>
          {t('addAmount')}
        </PanelNote>
      ) : null}
      {lost && reason && !choosing ? (
        <PanelNote>
          {t('reason', { reason: t(`reasons.${reason}`) })}
          {canEdit ? <Act className="ml-2 py-0" onClick={() => setChoosing(true)}>{t('changeReason')}</Act> : null}
        </PanelNote>
      ) : lost && canEdit ? (
        <div className="space-y-1.5 pb-2.5">
          <p className="text-[13px] text-muted-foreground">{t('askReason')}</p>
          <div className="flex flex-wrap gap-1.5">
            {CLOSED_REASONS.map((r) => (
              <Button key={r} type="button" size="sm" variant="outline" disabled={busy} onClick={() => void saveReason(r)}>
                {t(`reasons.${r}`)}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <EventLine
        event={lastEvent}
        kind={kind}
        clickAt={state?.ctwa_clid_at ?? null}
        open={selected?.kind !== 'closed'}
        wantsEvent={Boolean(selected?.meta_event)}
        canRetry={canEdit && !busy}
        onRetry={retry}
      />
    </PanelRow>
  );
}

/** What a sale is worth. Starts over once another amount is saved. */
function AmountField({ saved, disabled, onSave }: { saved: number | null; disabled: boolean; onSave: (draft: string) => Promise<void> }) {
  const t = useTranslations('LeadStages');
  const [draft, setDraft] = useState(saved != null ? String(saved) : '');
  return (
    <form
      className="flex items-center gap-2 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(draft);
      }}
    >
      <Input
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        aria-label={t('valueLabel')}
        placeholder={t('valueLabel')}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        className="h-8 min-w-0 flex-1"
      />
      <Button type="submit" size="sm" variant="outline" disabled={disabled || draft === (saved != null ? String(saved) : '')}>
        {t('saveValue')}
      </Button>
    </form>
  );
}

/**
 * One short line about the last event; all of it on hover. Meta credits an ad
 * lead to the ad only within 7 days of the click, so the days left stand there.
 */
function EventLine({ event, kind, clickAt, open, wantsEvent, canRetry, onRetry }: {
  event: CapiEventLog | null;
  kind: ClickKind | null;
  clickAt: string | null;
  open: boolean;
  /** The stage tells Meta or Google something. */
  wantsEvent: boolean;
  canRetry: boolean;
  onRetry: (id: string) => void;
}) {
  const t = useTranslations('LeadStages');
  const locale = useLocale();
  const text = useEventText();
  // Read once: the time that is left need not tick.
  const [now] = useState(() => Date.now());

  const left = kind && kind !== 'google' && open ? clickWindowDaysLeft(clickAt) : null;
  const days = left === null || left < 0 ? null : Math.max(1, Math.ceil(left));
  if (!event || event.status === 'skipped_no_clid') {
    if (!kind) return wantsEvent ? <PanelNote>{t('noAdClick')}</PanelNote> : null;
    if (left === null) return null;
    return days === null ? (
      <PanelNote className="text-amber-700 dark:text-amber-400" data-testid="click-window-expired">
        {t('clickExpired', { days: Math.floor(7 - left) })}
      </PanelNote>
    ) : (
      <PanelNote title={t('clickDaysLeft', { days })} data-testid="click-window-left">{t('daysToMark', { days })}</PanelNote>
    );
  }

  const stuck = isStalePending(event);
  const failed = event.status === 'failed' || stuck;
  const late = event.status === 'sent' && event.platform !== 'google' && !isWithinClickWindow(event.click_at, new Date(event.event_time));
  if (failed) {
    return (
      <PanelNote className="space-y-0.5">
        <p className="text-red-700 dark:text-red-400">{stuck ? t('stuck') : text(event, false)}</p>
        {event.status === 'failed' && event.error_message ? <p>{event.error_message}</p> : null}
        {event.status === 'failed' && event.next_try_at ? (
          <p>{t('triesAgain', { when: untilText(Date.parse(event.next_try_at) - now, locale) })}</p>
        ) : null}
        {canRetry ? <Act className="py-0.5 text-primary hover:underline" onClick={() => onRetry(event.id)}>{t('retry')}</Act> : null}
      </PanelNote>
    );
  }
  if (late) return <PanelNote className="text-amber-700 dark:text-amber-400">{t('sentLate', { event: event.event_name })}</PanelNote>;
  const sent = event.status === 'sent';
  return (
    <PanelNote className="flex items-center gap-1.5" title={[text(event, false), days && t('clickDaysLeft', { days })].filter(Boolean).join('. ')}>
      <TickDisc status={event.status} className="size-4" />
      <span className="min-w-0">
        {[sent ? t('sentTo', { to: event.platform === 'google' ? 'Google' : 'Meta' }) : text(event, false), days && t('daysLeft', { days })].filter(Boolean).join(' · ')}
      </span>
    </PanelNote>
  );
}

/** "in 40 minutes", "in 6 hours". */
function untilText(ms: number, locale: string): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const format = new Intl.RelativeTimeFormat(locale);
  return minutes < 90 ? format.format(minutes, 'minute') : format.format(Math.round(minutes / 60), 'hour');
}
