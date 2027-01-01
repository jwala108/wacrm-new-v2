'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, Copy } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { stateOf, type ClientState, type Problem } from '@/lib/admin/client-health';
import type { AdminClientRow } from '@/lib/admin/clients';
import { openClient } from '@/lib/admin/visit';
import { featureState } from '@/lib/features/view';
import type { Feature } from '@/lib/features/registry';
import { cn } from '@/lib/utils';
import type { PhoneHealth } from '@/lib/whatsapp/phone-health';

const LOOK: Record<ClientState, string> = {
  good: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  setup: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  stopped: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

function State({ of }: { of: ClientState }) {
  const t = useTranslations('Agency.health.state');
  return <span className={cn('inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', LOOK[of])}>{t(of)}</span>;
}

export const RANK: Record<ClientState, number> = { stopped: 0, setup: 1, good: 2 };

/** The words for one problem, short and long. */
function useProblemText() {
  const t = useTranslations('Agency.health');
  const tAlert = useTranslations('Notifications.whatsappAlert');
  return {
    title: (p: Problem) => t(`problem.${p.key}`, { page: p.page ?? '' }),
    text: (p: Problem) => (p.reason ? tAlert(p.reason) : t(`help.${p.key}`)),
  };
}

/** One grid for all rows, so that the columns line up whatever buttons a row has. */
export function AccountList({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto] lg:gap-x-4">
      {children}
    </ul>
  );
}

/**
 * One client or agency of a list: who it is and how to reach it, always in
 * sight; its health when opened.
 */
export function AccountRow({ row, name = row.name, tags, before, figures, actions, facts = [], canOpen }: {
  row: AdminClientRow;
  name?: string;
  tags?: ReactNode;
  before?: ReactNode;
  figures?: ReactNode;
  actions?: ReactNode;
  /** More lines for the health list, first. */
  facts?: [string, ReactNode][];
  /** The person can open this CRM, so "Fix" can take them to the right page. */
  canOpen: boolean;
}) {
  const t = useTranslations('Agency.health');
  const words = useProblemText();
  const [open, setOpen] = useState(false);
  const state = stateOf(row.problems);
  const id = `health-${row.accountId}`;
  return (
    <li className="px-4 py-3.5 lg:col-span-full lg:grid lg:grid-cols-subgrid">
      <div className="grid grid-cols-1 gap-y-3 lg:col-span-full lg:grid-cols-subgrid lg:items-center">
        <div className="flex min-w-0 items-center gap-3">
          {before}
          <div className="min-w-0">
            <p className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-foreground">{name}</span>
              {tags}
            </p>
            {figures && <p className="mt-0.5 truncate text-xs text-muted-foreground">{figures}</p>}
          </div>
        </div>
        <div className="min-w-0 text-sm">
          <p className="break-all text-foreground">{row.ownerEmail}</p>
          {row.phone
            ? <a href={`tel:${row.phone.replace(/ /g, '')}`} className="text-muted-foreground tabular-nums hover:underline">{row.phone}</a>
            : <span className="text-muted-foreground">{t('noPhone')}</span>}
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={t('open', { name })}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:-mx-2 lg:px-2 lg:hover:bg-muted"
        >
          <span className="min-w-0 flex-1">
            <State of={state} />
            {row.problems[0] && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{words.title(row.problems[0])}</span>}
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </button>
        {actions && <div className="flex justify-end gap-1.5">{actions}</div>}
      </div>
      {open && <div id={id} className="lg:col-span-full"><Details row={row} name={name} facts={facts} canOpen={canOpen} /></div>}
    </li>
  );
}

function Details({ row, name, facts, canOpen }: { row: AdminClientRow; name: string; facts: [string, ReactNode][]; canOpen: boolean }) {
  const t = useTranslations('Agency.health');
  const tVisit = useTranslations('Agency.visit');
  const tShare = useTranslations('Team.share');
  const format = useFormatter();
  const words = useProblemText();
  const [phone, setPhone] = useState<PhoneHealth | 'failed' | null>(null);
  const { whatsapp, ai, pages, adAccount, googleAds, events } = row.health;
  const connected = whatsapp?.status === 'connected';
  const has = (...any: Feature[]) => any.some((f) => featureState({ labels: {}, hidden: {}, features: row.features }, f) !== 'off');
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    if (!connected) return;
    let gone = false;
    fetch(`/api/admin/clients/${row.accountId}/number`)
      .then((res) => (res.ok ? res.json() : 'failed'))
      .catch(() => 'failed')
      .then((answer) => {
        if (!gone) setPhone(answer);
      });
    return () => {
      gone = true;
    };
  }, [connected, row.accountId]);

  const number = phone === null ? t('asking')
    : phone === 'failed' || !phone.displayPhoneNumber ? t('noAnswer')
    : `${phone.displayPhoneNumber}${phone.quality === 'UNKNOWN' ? '' : `, ${t(`quality.${phone.quality}`)}`}`;
  const pageNames = pages.map((p) => p.name).join(', ');
  const instagram = pages.flatMap((p) => (p.instagram ? [`@${p.instagram}`] : [])).join(', ');

  const lines: [string, ReactNode][] = [
    ...facts,
    [t('whatsapp'), !connected ? t('notConnected') : whatsapp.alert ? t('whatsappStopped', { number }) : number],
    ...(has('ai_replies') ? [[t('ai'), ai?.on ? t('aiOn', { count: Number(ai.replies) }) : t('off')] as [string, ReactNode]] : []),
    ...(has('lead_forms', 'messenger', 'comments') ? [[t('pages'), pageNames || t('notConnected')] as [string, ReactNode]] : []),
    ...(has('instagram') ? [[t('instagram'), instagram || t('notConnected')] as [string, ReactNode]] : []),
    ...(has('ads', 'ad_reports') ? [[t('adAccount'), adAccount || t('notConnected')] as [string, ReactNode]] : []),
    ...(has('capi') ? [[t('events'), !events?.on ? t('off') : events.failed ? t('eventsFailed') : events.at ? t('eventsSent', { when: when(events.at) }) : t('on')] as [string, ReactNode]] : []),
    ...(has('google_ads') ? [[t('googleAds'), t(googleAds ? 'on' : 'notConnected')] as [string, ReactNode]] : []),
    [t('lastLogin'), row.lastLoginAt ? when(row.lastLoginAt) : t('never')],
    [t('lastMessage'), row.lastInboundAt ? when(row.lastInboundAt) : t('never')],
    [t('leads'), t('leadsText', { total: row.leads, recent: row.newLeads })],
    [t('team'), String(row.teamSize)],
    [t('package'), row.package ?? t('noPackage')],
  ];

  const fix = async (p: Problem) => {
    if (!(await openClient(row.accountId, { path: p.fix }))) toast.error(tVisit('failed'));
  };
  const copy = (p: Problem) =>
    navigator.clipboard
      .writeText(t('tell', { name, problem: words.title(p), text: words.text(p) }))
      .then(() => toast.success(tShare('copied')))
      .catch(() => toast.error(tShare('copyFailed')));

  return (
    <div className="mt-4 space-y-4 rounded-xl bg-muted/50 p-4">
      {row.problems.length === 0 ? (
        <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{t('allGood')}</p>
      ) : (
        <ul className="space-y-3">
          {row.problems.map((p, i) => (
            <li key={`${p.key}${i}`} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-card p-3.5">
              <div className="min-w-0 flex-1 basis-72 space-y-0.5 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {words.title(p)}
                  <State of={p.level} />
                </p>
                <p className="text-muted-foreground">{words.text(p)}</p>
                {p.detail && <p className="text-xs break-words text-muted-foreground">{t('says', { text: p.detail })}</p>}
                {p.since && <p className="text-xs text-muted-foreground">{t('since', { when: when(p.since) })}</p>}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="min-h-10 lg:min-h-8" onClick={() => void copy(p)}>
                  <Copy /> {t('copy')}
                </Button>
                {canOpen && p.fix && (
                  <Button className="min-h-10 lg:min-h-8" onClick={() => void fix(p)}>{t('fix')}</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
        {lines.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
