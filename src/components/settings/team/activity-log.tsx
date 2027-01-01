'use client';

import { useCallback, useEffect, useState } from 'react';
import { format, isToday, isYesterday } from 'date-fns';
import { Database, Loader2, ShieldCheck, UserRound, UsersRound, type LucideIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { Feature } from '@/lib/features/registry';
import { Button } from '@/components/ui/button';
import { getDateLocale } from '@/i18n/date-locale';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const KINDS = ['All', 'Team', 'Access', 'Leads', 'Data'] as const;
type Kind = (typeof KINDS)[number];
const LOOK: Record<Exclude<Kind, 'All'>, { icon: LucideIcon; className: string }> = {
  Team: { icon: UsersRound, className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  Access: { icon: ShieldCheck, className: 'bg-primary/15 text-primary' },
  Leads: { icon: UserRound, className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  Data: { icon: Database, className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
};
const PAGE = 50;

interface Entry {
  id: number | string;
  actor_name: string | null;
  kind: Exclude<Kind, 'All'>;
  action: string;
  /** `on` and `off` are lists for the features an agency switched. */
  detail: Record<string, string | number | boolean | null | string[]>;
  created_at: string;
}

/** Who changed what in the team, newest first. Only admins can read it. */
export function ActivityLog() {
  const t = useTranslations('Team.activity');
  const tRoles = useTranslations('Settings.roles');
  const tAllow = useTranslations('Team.permissions');
  const tFeatures = useTranslations('Features.names');
  const features = (list: unknown) =>
    Array.isArray(list) && list.length ? list.map((f) => (tFeatures.has(f as Feature) ? tFeatures(f as Feature) : f)).join(', ') : 'none';
  const tStates = useTranslations('Features.states');
  const tPages = useTranslations('Agency.tabs');
  /** "Ads: Off, Deals: Hidden", of what the platform keeps from an agency. */
  const limits = (...all: unknown[]) =>
    all.flatMap((one) => Object.entries((one ?? {}) as Record<string, 'off' | 'hidden'>)).map(([key, state]) =>
      `${tFeatures.has(key as Feature) ? tFeatures(key as Feature) : tPages.has(key as 'usage') ? tPages(key as 'usage') : key}: ${tStates(state)}`).join(', ') || 'none';
  const locale = getDateLocale(useLocale());
  const [kind, setKind] = useState<Kind>('All');
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);

  const fetchPage = useCallback(
    async (from: number) => {
      let query = createClient()
        .from('team_activity')
        .select('id, actor_name, kind, action, detail, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + PAGE);
      if (kind !== 'All') query = query.eq('kind', kind);
      const { data, error } = await query;
      if (error) throw error;
      return data as Entry[];
    },
    [kind],
  );

  useEffect(() => {
    let cancelled = false;
    fetchPage(0)
      .then((rows) => {
        if (cancelled) return;
        setEntries(rows.slice(0, PAGE));
        setMore(rows.length > PAGE);
      })
      .catch((err) => {
        console.error('[ActivityLog] load error:', err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  async function loadMore() {
    try {
      const rows = await fetchPage(entries?.length ?? 0);
      setEntries((old) => [...(old ?? []), ...rows.slice(0, PAGE)]);
      setMore(rows.length > PAGE);
    } catch (err) {
      console.error('[ActivityLog] load error:', err);
      setFailed(true);
    }
  }

  function sentence(e: Entry) {
    const d = e.detail;
    const key =
      e.action === 'permission'
        ? d.on ? 'permissionOn' : 'permissionOff'
        : e.action === 'rules'
          ? d.on ? 'rulesOn' : 'rulesOff'
          : e.action === 'handover' && !d.to
            ? 'handoverShared'
            : e.action;
    if (!t.has(`did.${key}`)) return e.action;
    return t.rich(`did.${key}`, {
      who: e.actor_name ?? t('system'),
      member: String(d.member ?? ''),
      lead: String(d.lead ?? ''),
      from: String(d.from ?? ''),
      to: String(d.to ?? ''),
      email: String(d.email ?? ''),
      name: String(d.name ?? ''),
      limits: limits(d.limits, d.panel),
      count: Number(d.count ?? 0),
      on: features(d.on),
      off: features(d.off),
      role: d.role ? tRoles(String(d.role) as 'agent') : '',
      what: d.key ? tAllow((d.key === 'transfer' && d.role === 'admin' ? 'transferAny' : String(d.key)) as 'transfer') : '',
      b: (chunks) => <strong className="font-semibold">{chunks}</strong>,
    });
  }

  const days: { name: string; list: Entry[] }[] = [];
  for (const e of entries ?? []) {
    const at = new Date(e.created_at);
    const name = isToday(at) ? t('today') : isYesterday(at) ? t('yesterday') : format(at, 'd MMM yyyy', { locale });
    if (days.at(-1)?.name === name) days.at(-1)!.list.push(e);
    else days.push({ name, list: [e] });
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label={t('filter')} className="flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === kind}
            onClick={() => {
              if (k === kind) return;
              setKind(k);
              setEntries(null);
              setFailed(false);
            }}
            className={cn(
              'min-h-10 rounded-full border px-4 text-sm font-medium',
              k === kind
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`kinds.${k}`)}
          </button>
        ))}
      </div>
      {failed ? (
        <p role="alert" className="py-8 text-center text-sm text-destructive">{t('failed')}</p>
      ) : !entries ? (
        <Loader2 className="mx-auto my-10 size-6 animate-spin text-primary" />
      ) : days.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        days.map((day) => (
          <section key={day.name}>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">{day.name}</h3>
            <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
              {day.list.map((e) => {
                const { icon: Icon, className } = LOOK[e.kind];
                return (
                  <li key={e.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', className)}>
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 break-words text-foreground">
                      {sentence(e)}
                      {e.detail.reason && (
                        <span className="block text-xs text-muted-foreground">{e.detail.reason}</span>
                      )}
                    </span>
                    <time dateTime={e.created_at} className="shrink-0 text-xs text-muted-foreground">
                      {format(new Date(e.created_at), 'p', { locale })}
                    </time>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {more && !failed && (
        <Button variant="outline" className="h-11 w-full" onClick={() => void loadMore()}>
          {t('more')}
        </Button>
      )}
    </div>
  );
}
