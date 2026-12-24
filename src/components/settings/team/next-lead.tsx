'use client';

import { useEffect, useState } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import type { LeadRules } from '@/lib/leads/sharing';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

import { firstName, nameOf, type TeamMember } from './types';

interface Picked {
  user: string | null;
  why: 'wait' | 'night' | 'special' | 'least' | 'turns' | 'share' | 'backup';
  value: string | null;
  people: {
    id: string;
    name: string;
    open: number;
    limit: number;
    state: '' | 'blocked' | 'leave' | 'off' | 'full' | 'full_today' | 'hours' | 'had_it';
  }[];
}

/** Who would get a lead by the rules on the screen, saved or not. Moves nothing. */
export function NextLead({ rules, members }: { rules: LeadRules; members: TeamMember[] }) {
  const t = useTranslations('Team.next');
  const [night, setNight] = useState(false);
  const [about, setAbout] = useState('');
  const [samples, setSamples] = useState<string[]>([]);
  const [next, setNext] = useState<Picked | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Not at every key press.
    const timer = setTimeout(async () => {
      const { data, error } = await createClient().rpc('try_lead_rules', {
        p_rules: rules,
        p_night: night,
        p_sim: samples,
        p_about: about,
      });
      if (error) console.error('[NextLead] error:', error);
      if (!cancelled) setNext(error ? null : (data as Picked));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rules, night, about, samples]);

  const who = members.find((m) => m.user_id === next?.user);
  const topics = [...new Set(rules.specs.map((s) => s.v.trim()).filter(Boolean))];

  return (
    <aside
      aria-label={t('title')}
      className="min-w-0 flex-1 basis-full space-y-3 rounded-2xl border border-border bg-card p-4 lg:max-w-sm lg:basis-72"
    >
      <h3 className="text-sm font-semibold text-foreground">{t('title')}</h3>
      {!next ? (
        <Loader2 className="mx-auto my-8 size-5 animate-spin text-primary" />
      ) : (
        <>
          <div data-testid="next-lead" className="flex items-center gap-3 rounded-xl bg-primary/10 px-3.5 py-3">
            {who ? (
              <MemberAvatar name={nameOf(who)} url={who.avatar_url} className="size-11" />
            ) : (
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                <Bot className="size-5" />
              </span>
            )}
            <span className="min-w-0">
              <strong className="block truncate text-base font-semibold text-foreground">
                {who ? nameOf(who) : t('waits')}
              </strong>
              <span className="text-xs text-muted-foreground">
                {t(`why.${next.why}`, { value: next.value ?? '', time: rules.from })}
              </span>
            </span>
          </div>
          <ul className="space-y-3">
            {next.people.map((p) => (
              <li key={p.id}>
                <span className="flex justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-foreground">{firstName(p.name)}</span>
                  <span className={cn('shrink-0', p.state === 'full' ? 'text-destructive' : 'text-muted-foreground')}>
                    {p.state && `${t(`states.${p.state}`)}, `}
                    {p.limit ? t('of', { open: p.open, limit: p.limit }) : p.open}
                  </span>
                </span>
                <span className="mt-1 block h-2 overflow-hidden rounded bg-muted">
                  <span
                    className={cn(
                      'block h-full rounded',
                      p.id === next.user ? 'bg-primary' : p.state ? 'bg-muted-foreground/40' : 'bg-primary/40',
                    )}
                    style={{ width: `${Math.min(100, (p.open / (p.limit || 40)) * 100)}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Segments
        label={t('time')}
        value={night ? 'night' : 'day'}
        options={[
          { value: 'day', label: t('day') },
          { value: 'night', label: t('night') },
        ]}
        onPick={(v) => setNight(v === 'night')}
      />
      {topics.length > 0 && (
        <select
          aria-label={t('about')}
          value={topics.includes(about) ? about : ''}
          onChange={(e) => setAbout(e.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-card px-2.5 text-base text-foreground md:text-sm"
        >
          <option value="">{t('any')}</option>
          {topics.map((v) => (
            <option key={v} value={v}>{t('aboutOne', { value: v })}</option>
          ))}
        </select>
      )}
      <Button
        variant="outline"
        className="h-11 w-full"
        disabled={!next?.user}
        onClick={() => next?.user && setSamples([...samples, next.user])}
      >
        {t('try')}
      </Button>
      {samples.length > 0 && (
        <Button variant="ghost" className="h-11 w-full text-primary" onClick={() => setSamples([])}>
          {t('clear')}
        </Button>
      )}
    </aside>
  );
}
