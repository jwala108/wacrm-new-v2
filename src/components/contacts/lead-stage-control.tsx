'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, Clock, History, Loader2, RotateCw } from 'lucide-react';

import { TickDisc, useEventText } from '@/components/contacts/event-tick';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { canSendMessages } from '@/lib/auth/roles';
import { putLeadStage } from '@/lib/capi/client';
import { isStalePending } from '@/lib/capi/dispatch-rules';
import { stageChoice } from '@/lib/capi/ad-events';
import { clickKind, clickWindowDaysLeft, isWithinClickWindow, type ClickKind } from '@/lib/capi/events';
import { cn } from '@/lib/utils';
import type { CapiEventLog, LeadStage, LeadStageHistory } from '@/types';

type StageRow = LeadStage & { google: { label: string } | null };

interface ContactLeadState {
  lead_stage_id: string | null;
  lead_value: number | null;
  ctwa_clid: string | null;
  ctwa_clid_at: string | null;
}

/**
 * Lead stage dropdown for one contact, shared by the inbox sidebar and
 * the contact page. Changing it goes through
 * PUT /api/contacts/[id]/lead-stage, which also fires the mapped Meta
 * Conversions API event. Shows what happened to that event so agents
 * never have to open Events Manager to find out.
 */
export function LeadStageControl({ contactId }: { contactId: string }) {
  const t = useTranslations('LeadStages');
  const locale = useLocale();
  const eventText = useEventText();
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canSendMessages(accountRole) : false;

  const [stages, setStages] = useState<StageRow[]>([]);
  const [state, setState] = useState<ContactLeadState | null>(null);
  const [events, setEvents] = useState<CapiEventLog[]>([]);
  const [showEvents, setShowEvents] = useState(false);
  const [busy, setBusy] = useState(false);
  // The server's last word on whether a Purchase waits for its amount.
  const [held, setHeld] = useState<{ contactId: string; needsValue: boolean } | null>(null);
  const [valueDraft, setValueDraft] = useState('');
  const [history, setHistory] = useState<LeadStageHistory[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [stagesRes, contactRes, eventRes, historyRes] = await Promise.all([
      supabase.from('lead_stages').select('*, google:ad_events(label)').order('position'),
      supabase
        .from('contacts')
        .select('lead_stage_id, lead_value, ctwa_clid, ctwa_clid_at')
        .eq('id', contactId)
        .maybeSingle(),
      supabase
        .from('capi_events_log')
        .select('*')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('lead_stage_history')
        .select('*')
        .eq('contact_id', contactId)
        .order('changed_at', { ascending: false })
        .limit(10),
    ]);
    setStages((stagesRes.data as StageRow[] | null) ?? []);
    const contact = contactRes.data as ContactLeadState | null;
    setState(contact);
    setValueDraft(contact?.lead_value != null ? String(contact.lead_value) : '');
    setEvents((eventRes.data as CapiEventLog[] | null) ?? []);
    setHistory((historyRes.data as LeadStageHistory[] | null) ?? []);
  }, [contactId]);

  useEffect(() => {
    load();
  }, [load]);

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
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : failMessage);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveValue() {
    const trimmed = valueDraft.trim();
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

  return (
    <div className="space-y-2" data-testid="lead-stage-control">
      <label className="block px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t('label')}
      </label>
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: selected?.color ?? '#9ca3af' }}
        />
        <select
          aria-label={t('label')}
          value={state?.lead_stage_id ?? ''}
          disabled={!canEdit || busy || !state}
          onChange={(e) =>
            e.target.value &&
            put({ stage_id: e.target.value }, t('changeFailed'))
          }
          className="h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
        >
          {state?.lead_stage_id ? null : <option value="">—</option>}
          {stages.some((s) => s.kind !== 'closed') ? (
            <optgroup label={t('openStages')}>
              {stages
                .filter((s) => s.kind !== 'closed')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </optgroup>
          ) : null}
          {stages.some((s) => s.kind === 'closed') ? (
            <optgroup label={t('closedStages')}>
              {stages
                .filter((s) => s.kind === 'closed')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </optgroup>
          ) : null}
        </select>
        {busy ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
      </div>

      {stageEvent ? (
        <p className="px-1 text-xs text-muted-foreground">
          {t('sendsEvent', { event: stageEvent, to: toGoogle ? 'Google' : 'Meta' })}
        </p>
      ) : null}

      {selected?.meta_event === 'Purchase' ? (
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            aria-label={t('valueLabel')}
            placeholder={t('valuePlaceholder')}
            value={valueDraft}
            disabled={!canEdit || busy}
            onChange={(e) => setValueDraft(e.target.value)}
            onBlur={saveValue}
            className="h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
          />
        </div>
      ) : null}

      {purchaseHeld ? (
        <p className="flex items-start gap-1 px-1 text-xs text-amber-600">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {t('amountMissing', { count: 1 })}
        </p>
      ) : null}

      <CapiStatusLine
        event={lastEvent}
        kind={kind}
        canRetry={canEdit && !busy}
        onRetry={retry}
      />

      {events.length > 1 ? (
        <div className="px-1">
          <button
            type="button"
            aria-expanded={showEvents}
            onClick={() => setShowEvents((v) => !v)}
            className="cursor-pointer text-xs font-medium text-primary hover:underline"
          >
            {t(showEvents ? 'hideEvents' : 'allEvents')}
          </button>
          {showEvents ? (
            <ul className="mt-1.5 space-y-2 rounded-lg bg-muted/60 p-2.5 text-xs" data-testid="lead-events">
              {events.map((e) => (
                <li key={e.id} className="flex items-start gap-2">
                  <TickDisc status={e.status} className="size-4" />
                  <span className="min-w-0 flex-1 wrap-break-word text-foreground">{eventText(e)}</span>
                  <time dateTime={e.created_at} className="shrink-0 text-muted-foreground">
                    {new Date(e.created_at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  </time>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {state?.ctwa_clid && !toGoogle ? <ClickWindowNote clickAt={state.ctwa_clid_at} /> : null}

      {history.length > 0 ? (
        <div className="px-1">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            style={{ cursor: 'pointer' }}
          >
            <History className="size-3" />
            {t('historyToggle', { count: history.length })}
          </button>
          {showHistory ? (
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground" data-testid="lead-stage-history">
              {history.map((h) => (
                <li key={h.id}>
                  {t('historyRow', {
                    from: h.from_stage_name ?? '-',
                    to: h.to_stage_name ?? '-',
                    when: new Date(h.changed_at).toLocaleString(),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CapiStatusLine({
  event,
  kind,
  canRetry,
  onRetry,
}: {
  event: CapiEventLog | null;
  kind: ClickKind | null;
  canRetry: boolean;
  onRetry: (id: string) => void;
}) {
  const t = useTranslations('LeadStages');
  const locale = useLocale();
  const text = useEventText();
  // Read once: the time that is left need not tick.
  const [now] = useState(() => Date.now());

  if (!event || event.status === 'skipped_no_clid') {
    return <p className="px-1 text-xs text-muted-foreground">{t(kind ? `from.${kind}` : 'noAdClick')}</p>;
  }
  const stuck = isStalePending(event);
  const failed = event.status === 'failed' || stuck;
  const late = event.status === 'sent' && event.platform !== 'google' && !isWithinClickWindow(event.click_at, new Date(event.event_time));
  return (
    <div className="space-y-1 px-1 text-xs">
      <p
        className={cn(
          'flex items-start gap-1.5',
          failed ? 'text-red-700 dark:text-red-400'
            : event.status === 'sent' && !late ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-amber-700 dark:text-amber-400',
        )}
      >
        <TickDisc status={stuck ? 'failed' : event.status} className="size-4" />
        <span className="min-w-0 wrap-break-word">
          {stuck ? t('stuck') : late ? t('sentLate', { event: event.event_name }) : text(event, false)}
        </span>
      </p>
      {event.status === 'failed' && event.error_message ? (
        <p className="wrap-break-word text-muted-foreground">{event.error_message}</p>
      ) : null}
      {event.status === 'failed' && event.next_try_at ? (
        <p className="text-muted-foreground">{t('triesAgain', { when: untilText(Date.parse(event.next_try_at) - now, locale) })}</p>
      ) : null}
      {failed && canRetry ? (
        <button
          type="button"
          onClick={() => onRetry(event.id)}
          className="inline-flex cursor-pointer items-center gap-1 text-primary hover:underline"
        >
          <RotateCw className="size-3" />
          {t('retry')}
        </button>
      ) : null}
    </div>
  );
}

/** "in 40 minutes", "in 6 hours". */
function untilText(ms: number, locale: string): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const format = new Intl.RelativeTimeFormat(locale);
  return minutes < 90 ? format.format(minutes, 'minute') : format.format(Math.round(minutes / 60), 'hour');
}

/**
 * Meta credits an ad lead to the ad only when it is marked within 7 days
 * of the click. Tell the agent how long is left, or that it is too late.
 */
function ClickWindowNote({ clickAt }: { clickAt: string | null }) {
  const t = useTranslations('LeadStages');
  const left = clickWindowDaysLeft(clickAt);
  if (left === null) return null;
  if (left < 0) {
    const ago = Math.floor(7 - left);
    return (
      <p className="flex items-start gap-1 px-1 text-xs text-amber-600" data-testid="click-window-expired">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        {t('clickExpired', { days: ago })}
      </p>
    );
  }
  return (
    <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground" data-testid="click-window-left">
      <Clock className="size-3.5 shrink-0" />
      {t('clickDaysLeft', { days: Math.max(1, Math.ceil(left)) })}
    </p>
  );
}
