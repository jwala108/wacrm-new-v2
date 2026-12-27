'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { dayName, MONDAY_FIRST } from '@/components/drip/campaign-rules';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';
import type { Feature } from '@/lib/features/registry';
import { settingsClosed } from '@/lib/features/view';
import { officeHours } from '@/lib/drip/types';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { ask } from './meta-pages/parts';
import type { SettingsSection } from './settings-sections';

type Tone = 'ok' | 'bad' | 'off';
interface State {
  tone: Tone;
  text: string;
  detail?: string;
}

const DOT: Record<Tone, string> = { ok: 'bg-emerald-600', bad: 'bg-amber-500', off: 'bg-muted-foreground/40' };

type Open = (section: SettingsSection, view?: string) => void;

/** Settings > Overview: what works, what needs a look, and where the rest is. */
export function SettingsOverview({ onSelect }: { onSelect: Open }) {
  const t = useTranslations('Settings.overview');
  const { canEditSettings } = useAuth();
  return (
    <section className="max-w-3xl animate-in fade-in-50 space-y-6 duration-200">
      {canEditSettings ? (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold">{t('connections')}</h2>
          <Connections onSelect={onSelect} />
        </div>
      ) : null}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold">{t('business')}</h2>
        <Business onSelect={onSelect} />
      </div>
    </section>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{children}</div>;
}

function Row({ title, state, detail, onClick }: { title: string; state?: State | null; detail?: string; onClick: () => void }) {
  const under = state?.detail ?? detail;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-16 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-[1_1_12rem]">
          <span className="block text-sm font-semibold">{title}</span>
          {under ? <span className="block text-xs text-muted-foreground">{under}</span> : null}
        </span>
        {state === null ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
        {state ? (
          <span className="flex items-center gap-2 text-xs font-medium">
            <span aria-hidden className={cn('size-2 rounded-full', DOT[state.tone])} />
            {state.text}
          </span>
        ) : null}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

const CONNECTIONS = ['whatsapp', 'pages', 'meta', 'google', 'keys'] as const;
type Connection = (typeof CONNECTIONS)[number];
const OPENS: Record<Connection, [SettingsSection, string?]> = {
  whatsapp: ['whatsapp'],
  pages: ['meta-pages'],
  meta: ['ad-events', 'connect'],
  google: ['ad-events', 'connect'],
  keys: ['api'],
};

const needs: Partial<Record<Connection, Feature>> = { meta: 'capi', google: 'google_ads' };

function Connections({ onSelect }: { onSelect: Open }) {
  const { closed, features } = useView();
  const t = useTranslations('Settings.overview');
  const { accountId } = useAuth();
  const [states, setStates] = useState<Partial<Record<Connection, State>>>({});

  useEffect(() => {
    if (!accountId) return;
    let gone = false;
    const db = createClient();
    const unknown: State = { tone: 'off', text: t('unknown') };
    // Each line comes as soon as its own answer is there.
    const read: Record<Connection, () => Promise<State>> = {
      async whatsapp() {
        const { ok, answer } = await ask('/api/whatsapp/config');
        if (!ok) return unknown;
        if (answer.connected) return { tone: 'ok', text: t('working'), detail: answer.phone_info?.display_phone_number };
        return answer.reason === 'no_config' ? { tone: 'off', text: t('notConnected') } : { tone: 'bad', text: t('connectAgain') };
      },
      async pages() {
        const { data, error } = await db.from('meta_pages').select('name, leads_on, messages_on, leads_problem, messages_problem').eq('account_id', accountId);
        if (error) return unknown;
        const on = data.filter((p) => p.leads_on || p.messages_on);
        if (!on.length) return { tone: 'off', text: t('notConnected') };
        const detail = on.map((p) => p.name).join(', ');
        return on.some((p) => p.leads_problem || p.messages_problem)
          ? { tone: 'bad', text: t('needsLook'), detail }
          : { tone: 'ok', text: t('working'), detail };
      },
      async meta() {
        const [{ ok, answer }, last] = await Promise.all([
          ask('/api/capi/config'),
          db.from('capi_events_log').select('status').eq('account_id', accountId).eq('platform', 'meta').in('status', ['sent', 'failed']).order('created_at', { ascending: false }).limit(1),
        ]);
        if (!ok) return unknown;
        if (!answer.dataset_id || !answer.is_enabled) return { tone: 'off', text: t('notConnected') };
        if (last.data?.[0]?.status === 'failed') return { tone: 'bad', text: t('lastFailed') };
        return { tone: 'ok', text: t('connected') };
      },
      async google() {
        const { ok, answer } = await ask('/api/google-ads');
        if (!ok) return unknown;
        return answer.connected ? { tone: 'ok', text: t('connected') } : { tone: 'off', text: t('notConnected') };
      },
      async keys() {
        const { count, error } = await db.from('api_keys').select('id', { count: 'exact', head: true }).eq('account_id', accountId).is('revoked_at', null);
        if (error) return unknown;
        return count ? { tone: 'ok', text: t('keys', { count }) } : { tone: 'off', text: t('noKeys') };
      },
    };
    for (const key of CONNECTIONS) {
      void read[key]().catch(() => unknown).then((state) => {
        if (!gone) setStates((now) => ({ ...now, [key]: state }));
      });
    }
    return () => {
      gone = true;
    };
  }, [accountId, t]);

  return (
    <List>
      {CONNECTIONS.filter((key) => (!needs[key] || features.has(needs[key])) && !settingsClosed(closed, OPENS[key][0])).map((key) => (
        <Row key={key} title={t(`rows.${key}.title`)} detail={t(`rows.${key}.text`)} state={states[key] ?? null} onClick={() => onSelect(...OPENS[key])} />
      ))}
    </List>
  );
}

function Business({ onSelect }: { onSelect: Open }) {
  const { closed } = useView();
  const t = useTranslations('Settings.overview');
  const tSections = useTranslations('Settings.sections');
  const tRoles = useTranslations('Settings.roles');
  const locale = useLocale();
  const { accountId, accountRole, profile, defaultCurrency, canEditSettings } = useAuth();
  const [counts, setCounts] = useState<{ members: number; stages: number; tags: number; timing: string } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let gone = false;
    const db = createClient();
    const count = (table: 'lead_stages' | 'tags') => db.from(table).select('id', { count: 'exact', head: true }).eq('account_id', accountId);
    void Promise.all([
      ask('/api/account/members'),
      count('lead_stages'),
      count('tags'),
      db.from('accounts').select('office_hours').eq('id', accountId).single(),
      db.from('drip_campaigns').select('timezone, send_days, send_from, send_to').eq('account_id', accountId).order('created_at').limit(1),
      db.from('follow_up_settings').select('timezone, send_time').eq('account_id', accountId).maybeSingle(),
    ]).then(([members, stages, tags, account, campaigns, settings]) => {
      if (gone || !members.ok || stages.error || tags.error || account.error) return;
      const office = officeHours(campaigns.data ?? [], settings.data, account.data.office_hours);
      const days = office.send_days;
      setCounts({
        members: (members.answer.members as { blocked: boolean }[]).filter((m) => !m.blocked).length,
        stages: stages.count ?? 0,
        tags: tags.count ?? 0,
        timing: t('timing', { days: days.length === 7 ? t('everyDay') : MONDAY_FIRST.filter((d) => days.includes(d)).map((d) => dayName(d, locale)).join(', '), from: office.from, to: office.to }),
      });
    });
    return () => {
      gone = true;
    };
  }, [accountId, locale, t]);

  const me = [profile?.full_name || profile?.email, accountRole ? tRoles(accountRole) : null].filter(Boolean).join(', ');
  return (
    <List>
      {settingsClosed(closed, 'members') ? null : <Row title={tSections('members')} detail={counts ? t('membersCount', { count: counts.members }) : ' '} onClick={() => onSelect('members')} />}
      {settingsClosed(closed, 'stages') ? null : <Row title={tSections('stages')} detail={counts ? t('stagesCount', { stages: counts.stages, tags: counts.tags }) : ' '} onClick={() => onSelect('stages')} />}
      <Row title={tSections('account')} detail={me} onClick={() => onSelect('account')} />
      {canEditSettings && !closed.has('settings.business') ? (
        <Row title={t('businessDetails')} detail={[defaultCurrency, counts?.timing].filter(Boolean).join(', ')} onClick={() => onSelect('account', 'business')} />
      ) : null}
    </List>
  );
}
