'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { PlatformIcon, TickDisc, useEventText } from '@/components/contacts/event-tick';
import { Button } from '@/components/ui/button';
import { isStalePending } from '@/lib/capi/dispatch-rules';
import { isWithinClickWindow } from '@/lib/capi/events';
import { eventHealthHint } from '@/lib/capi/health';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { CapiEventLog } from '@/types';

type Row = CapiEventLog & { contacts: { name: string | null; phone: string | null } | null };

const PAGE = 50;
const WEEK = 7 * 86_400_000;

/** What went to Meta and Google, and what did not. */
export function EventsTab({ canRetry }: { canRetry: boolean }) {
  const t = useTranslations('AdEvents.events');
  const tHealth = useTranslations('LeadStages.settings.health');
  const tSettings = useTranslations('LeadStages.settings');
  const locale = useLocale();
  const text = useEventText();
  const [data, setData] = useState<{ rows: Row[]; failed: Row[]; counts: number[] } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [lead, setLead] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = createClient();
    const since = new Date(Date.now() - WEEK).toISOString();
    const log = () => db.from('capi_events_log').select('*, contacts!inner(name, phone)').is('contacts.deleted_at', null);
    const count = { count: 'exact', head: true } as const;
    const [rows, failed, sent, waiting, noClick] = await Promise.all([
      log().neq('status', 'skipped_no_clid').order('created_at', { ascending: false }).limit(shown + 1),
      log().eq('status', 'failed').gte('created_at', since).order('created_at', { ascending: false }).limit(100),
      db.from('capi_events_log').select('id, contacts!inner(id)', count).is('contacts.deleted_at', null).eq('status', 'sent').gte('updated_at', since),
      db.from('contacts').select('id', count).is('deleted_at', null).not('ctwa_clid', 'is', null).is('capi_last_status', null),
      db.from('contacts').select('id', count).is('deleted_at', null).in('lead_source', ['meta', 'google']).is('ctwa_clid', null),
    ]);
    if (rows.error || failed.error) toast.error(t('loadFailed'));
    setData({
      rows: (rows.data as Row[] | null) ?? [],
      failed: (failed.data as Row[] | null) ?? [],
      counts: [sent.count ?? 0, waiting.count ?? 0, failed.data?.length ?? 0, noClick.count ?? 0],
    });
  }, [shown, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function resend(rows: Row[]) {
    setBusy(true);
    let failed = 0;
    // One after the other: Meta limits how fast events may come.
    for (const row of rows) {
      const res = await fetch(`/api/capi/events/${row.id}/retry`, { method: 'POST' }).catch(() => null);
      const answer = res && ((await res.json().catch(() => ({}))) as { ok?: boolean });
      if (!answer?.ok) failed += 1;
    }
    await load();
    setBusy(false);
    if (failed) toast.error(t('resendFailed', { count: failed }));
    else toast.success(t('resent', { count: rows.length }));
  }

  if (!data) return <Loader2 className="size-5 animate-spin text-muted-foreground" />;
  const { failed, counts } = data;
  const problem = failed[0];
  const hint = failed.length && problem.platform === 'meta' ? eventHealthHint(failed.filter((r) => r.platform === 'meta')) : null;
  const notice = problem ? null : eventHealthHint(data.rows.filter((r) => r.platform === 'meta'));

  return (
    <div className="space-y-4">
      {problem ? (
        <section role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 dark:border-red-900 dark:bg-red-950/40">
          <div className="min-w-0 flex-[1_1_18rem]">
            <p className="text-sm font-semibold text-red-800 dark:text-red-300">
              {t('notReached', {
                count: failed.length,
                to: [...new Set(failed.map((r) => (r.platform === 'google' ? 'Google' : 'Meta')))].join(', '),
              })}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed wrap-break-word text-red-900/80 dark:text-red-200/80">
              {hint && hint !== 'failing' ? tHealth(hint) : problem.error_message}
            </p>
          </div>
          {canRetry ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void resend(failed)}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('sendAgain')}
            </Button>
          ) : null}
        </section>
      ) : null}

      {notice ? (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed">{tHealth(notice)}</p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {(['sent', 'waiting', 'notSent', 'noClick'] as const).map((key, i) => (
          <div key={key} className="rounded-xl border border-border bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">{t(key)}</dt>
            <dd className={cn('mt-1 text-2xl font-bold tabular-nums', key === 'notSent' && counts[i] > 0 && 'text-red-700 dark:text-red-400')}>{counts[i]}</dd>
          </div>
        ))}
      </dl>

      {data.rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {data.rows.slice(0, shown).map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
              <TickDisc status={row.status} />
              <PlatformIcon platform={row.platform} />
              <button
                type="button"
                onClick={() => setLead(row.contact_id)}
                className="min-h-9 w-36 cursor-pointer truncate rounded text-left font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {row.contacts?.name || row.contacts?.phone || '-'}
              </button>
              <span className={cn('min-w-0 flex-[1_1_14rem] wrap-break-word', row.status === 'failed' ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')}>
                {text(row)}
                {row.platform === 'meta' && row.status === 'sent' && !isWithinClickWindow(row.click_at, new Date(row.event_time)) ? (
                  <span className="block text-xs text-amber-700 dark:text-amber-400">{tSettings('lateNote')}</span>
                ) : null}
              </span>
              <time dateTime={row.created_at} className="text-xs text-muted-foreground">
                {new Date(row.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
              {canRetry && (row.status === 'failed' || isStalePending(row)) ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void resend([row])}>{t('sendAgain')}</Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {data.rows.length > shown ? (
        <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + PAGE)}>{t('more')}</Button>
      ) : null}
      <Link href="/ads/reports" className="block w-fit text-sm font-medium text-primary hover:underline">{t('reports')}</Link>
      <ContactDetailView open={lead !== null} contactId={lead} onOpenChange={(open) => !open && setLead(null)} onUpdated={() => void load()} />
    </div>
  );
}
