'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeftRight,
  Bot,
  ChevronRight,
  Clock,
  Loader2,
  Plus,
  Route,
  Send,
  UserRound,
  UsersRound,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Choice } from '@/components/leads/choice';
import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import {
  personRule,
  RECOMMENDED,
  SPECIAL_KINDS,
  type LeadRules,
  type PersonRule,
  type SpecialRule,
} from '@/lib/leads/sharing';
import { loadLeadRules } from '@/lib/leads/transfer';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

import { NextLead } from './next-lead';
import { firstName, nameOf, send, type TeamMember } from './types';

const FIELD =
  'h-11 max-w-full rounded-lg border border-input bg-card px-2.5 text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm';
/** Monday first; 0 is Sunday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

type Section = 'when' | 'how' | 'who' | 'hours' | 'late' | 'back' | 'pass' | 'specs';

/** Every rule for who gets a new lead, each one can be changed. */
export function LeadSharing({ members }: { members: TeamMember[] }) {
  const t = useTranslations('Team.sharing');
  const locale = useLocale();
  const { accountId } = useAuth();
  const [rules, setRules] = useState<LeadRules | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<Section | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    loadLeadRules(createClient(), accountId)
      .then((r) => {
        if (cancelled) return;
        setEnabled(r.enabled);
        // Before the first save, working hours are those of this computer.
        setRules(r.saved ? r.rules : { ...r.rules, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      })
      .catch((err) => {
        console.error('[LeadSharing] load error:', err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const crew = useMemo(() => members.filter((m) => m.role !== 'viewer'), [members]);
  // Everyone written out, as the server wants it.
  const full = useMemo(
    () =>
      rules && {
        ...rules,
        people: Object.fromEntries(crew.map((m) => [m.user_id, personRule(rules, m.user_id, m.role)])),
      },
    [rules, crew],
  );

  if (failed) {
    return <p role="alert" className="py-10 text-center text-sm text-destructive">{t('loadFailed')}</p>;
  }
  if (!rules || !full) return <Loader2 className="mx-auto my-12 size-6 animate-spin text-primary" />;

  const set = (change: Partial<LeadRules>) => {
    setRules({ ...rules, ...change });
    setDirty(true);
  };
  const setPerson = (id: string, change: Partial<PersonRule>) =>
    set({ people: { ...full.people, [id]: { ...full.people[id], ...change } } });
  const setSpec = (i: number, change: Partial<SpecialRule>) =>
    set({ specs: rules.specs.map((s, n) => (n === i ? { ...s, ...change } : s)) });

  async function save(on: boolean, next: LeadRules, done: string) {
    // An unfinished line says nothing.
    const specs = next.specs.filter((s) => s.v.trim());
    setBusy(true);
    try {
      await send('PUT', '/api/account/lead-sharing', { enabled: on, rules: { ...next, specs } });
      setRules({ ...next, specs });
      setEnabled(on);
      setDirty(false);
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  const shares = crew.reduce((sum, m) => sum + full.people[m.user_id].sh, 0);
  const gets = crew.filter((m) => full.people[m.user_id].st === 'on' && !m.blocked_at);
  const limits = new Set(gets.map((m) => full.people[m.user_id].lim));
  const limit = [...limits][0] ?? 0;
  const live = crew.filter((m) => !m.blocked_at);
  const owner = crew.find((m) => m.role === 'owner');
  const person = (id: string | null) => {
    const m = crew.find((x) => x.user_id === id);
    return m ? firstName(nameOf(m)) : '';
  };
  // 4 January 1970 was a Sunday.
  const dayName = (d: number) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(1970, 0, 4 + d)));

  const summary: Record<Section, string> = {
    when: t(`when.${rules.when}`),
    how: t(`how.${rules.how}`),
    who:
      limits.size > 1
        ? t('who.different', { count: gets.length })
        : limit
          ? t('who.upTo', { count: gets.length, limit })
          : t('who.noLimit', { count: gets.length }),
    hours: t('hours.summary', {
      days: rules.days.length === 7 ? t('hours.everyDay') : WEEK.filter((d) => rules.days.includes(d)).map(dayName).join(', '),
      from: rules.from,
      till: rules.till,
    }),
    late: rules.move
      ? t('late.moved', { alert: rules.alert, move: rules.moveMin })
      : t('late.stays', { alert: rules.alert }),
    back: t(`back.${rules.back}`),
    pass: rules.needWhy ? t('pass.withReason', { how: t(`pass.${rules.pass}`) }) : t(`pass.${rules.pass}`),
    specs: rules.specs.length
      ? rules.specs.map((s) => t('specs.one', { value: s.v || '…', name: person(s.to) })).join(', ')
      : t('specs.none'),
  };

  const options = <K extends 'when' | 'how' | 'night' | 'back' | 'pass'>(key: K, list: LeadRules[K][]) => (
    <div role="radiogroup" className="space-y-2">
      {list.map((value) => (
        <Choice
          key={value}
          on={rules[key] === value}
          onPick={() =>
            set({
              [key]: value,
              ...(value === 'one' && !rules.nightWho ? { nightWho: owner?.user_id ?? null } : {}),
              // A fixed share of nothing would be nobody's.
              ...(value === 'share' && shares === 0
                ? {
                    people: Object.fromEntries(
                      crew.map((m) => [m.user_id, { ...full.people[m.user_id], sh: gets.includes(m) ? 1 : 0 }]),
                    ),
                  }
                : {}),
            } as Partial<LeadRules>)
          }
          title={t(`${key}.${value}` as 'when.ai')}
          text={t(`${key}.${value}Text` as 'when.aiText')}
        />
      ))}
    </div>
  );
  const personSelect = (label: string, value: string, onPick: (id: string) => void) => (
    <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} className={FIELD}>
      {live.map((m) => (
        <option key={m.user_id} value={m.user_id}>{nameOf(m)}</option>
      ))}
      {/* Blocked since the rule was made. */}
      {!live.some((m) => m.user_id === value) && <option value={value}>{person(value) || '–'}</option>}
    </select>
  );

  const bodies: Record<Section, ReactNode> = {
    when: options('when', ['ai', 'first']),
    how: (
      <>
        {options('how', ['least', 'turns', 'share'])}
        {rules.how === 'share' && (
          <div className="mt-2">
            {crew.map((m) => (
              <Line key={m.user_id} label={nameOf(m)}>
                <Count
                  label={t('how.shareOf', { name: nameOf(m) })}
                  value={full.people[m.user_id].sh}
                  max={1000}
                  onChange={(sh) => setPerson(m.user_id, { sh })}
                />
                <Unit>{shares ? Math.round((full.people[m.user_id].sh / shares) * 100) : 0}%</Unit>
              </Line>
            ))}
          </div>
        )}
      </>
    ),
    who: (
      <>
        <ul className="divide-y divide-border">
          {crew.map((m) => {
            const p = full.people[m.user_id];
            const name = nameOf(m);
            return (
              <li key={m.user_id} className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-[3fr_3fr_2fr_2fr]">
                <span className="col-span-full flex min-w-0 items-center gap-2.5 text-sm font-semibold text-foreground">
                  <MemberAvatar name={name} url={m.avatar_url} className="size-8" />
                  <span className="truncate">{name}</span>
                </span>
                <Small label={t('who.status')}>
                  <select
                    aria-label={t('who.statusOf', { name })}
                    value={p.st}
                    onChange={(e) => setPerson(m.user_id, { st: e.target.value as PersonRule['st'] })}
                    className={cn(FIELD, 'w-full')}
                  >
                    {(['on', 'leave', 'off'] as const).map((v) => (
                      <option key={v} value={v}>{t(`who.${v}`)}</option>
                    ))}
                  </select>
                </Small>
                <Small label={t('who.hours')}>
                  <select
                    aria-label={t('who.hoursOf', { name })}
                    value={p.hrs}
                    onChange={(e) => setPerson(m.user_id, { hrs: e.target.value as PersonRule['hrs'] })}
                    className={cn(FIELD, 'w-full')}
                  >
                    <option value="team">{t('who.team')}</option>
                    <option value="early">9:00 – 14:00</option>
                    <option value="late">14:00 – 21:00</option>
                  </select>
                </Small>
                <Small label={t('who.limit')}>
                  <Count label={t('who.limitOf', { name })} value={p.lim} className="w-full" onChange={(lim) => setPerson(m.user_id, { lim })} />
                </Small>
                <Small label={t('who.day')}>
                  <Count label={t('who.dayOf', { name })} value={p.day} className="w-full" onChange={(day) => setPerson(m.user_id, { day })} />
                </Small>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">{t('who.zero')}</p>
      </>
    ),
    hours: (
      <div className="space-y-4">
        <div role="group" aria-label={t('hours.days')} className="flex flex-wrap gap-1.5">
          {WEEK.map((d) => {
            const on = rules.days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                // At least one day, or nobody would ever get a lead.
                disabled={on && rules.days.length === 1}
                onClick={() => set({ days: on ? rules.days.filter((x) => x !== d) : [...rules.days, d] })}
                className={cn(
                  'min-h-11 min-w-13 rounded-lg border px-2 text-sm font-medium',
                  on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground',
                )}
              >
                {dayName(d)}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <select aria-label={t('hours.from')} value={rules.from} onChange={(e) => set({ from: e.target.value })} className={FIELD}>
            {TIMES.filter((x) => x < rules.till).map((x) => <option key={x}>{x}</option>)}
          </select>
          {t('hours.to')}
          <select aria-label={t('hours.till')} value={rules.till} onChange={(e) => set({ till: e.target.value })} className={FIELD}>
            {TIMES.filter((x) => x > rules.from).map((x) => <option key={x}>{x}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">{rules.tz.replaceAll('_', ' ')}</span>
        </div>
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">{t('night.title')}</h4>
          {options('night', ['wait', 'now', 'one'])}
          {rules.night === 'one' && (
            <Line label={t('night.person')}>
              {personSelect(t('night.person'), rules.nightWho ?? '', (nightWho) => set({ nightWho }))}
            </Line>
          )}
        </div>
      </div>
    ),
    late: (
      <>
        <Line label={t('late.alert')}>
          <Count label={t('late.alert')} min={1} max={1440} value={rules.alert} onChange={(alert) => set({ alert })} />
          <Unit>{t('late.min')}</Unit>
        </Line>
        <Toggle label={t('late.move')} on={rules.move} onChange={(move) => set({ move })} />
        {rules.move && (
          <>
            <Line label={t('late.moveAfter')}>
              <Count label={t('late.moveAfter')} min={1} max={1440} value={rules.moveMin} onChange={(moveMin) => set({ moveMin })} />
              <Unit>{t('late.min')}</Unit>
            </Line>
            <Line label={t('late.most')}>
              <Count label={t('late.most')} min={1} max={20} value={rules.tries} onChange={(tries) => set({ tries })} />
              <Unit>{t('late.times')}</Unit>
            </Line>
          </>
        )}
        <Toggle label={t('late.keep')} on={rules.keep} onChange={(keep) => set({ keep })} />
        <Toggle label={t('late.clock')} on={rules.clock} onChange={(clock) => set({ clock })} />
        <Line label={t('late.backup')}>
          {personSelect(t('late.backup'), rules.backup ?? owner?.user_id ?? '', (backup) => set({ backup }))}
        </Line>
      </>
    ),
    back: (
      <>
        {options('back', ['away', 'same', 'new'])}
        <div className="mt-2">
          <Line label={t('back.cold')}>
            <Count label={t('back.cold')} min={1} max={3650} value={rules.cold} onChange={(cold) => set({ cold })} />
            <Unit>{t('back.days')}</Unit>
          </Line>
        </div>
      </>
    ),
    pass: (
      <>
        {options('pass', ['direct', 'accept', 'admin'])}
        <div className="mt-2">
          <Toggle label={t('pass.needWhy')} on={rules.needWhy} onChange={(needWhy) => set({ needWhy })} />
        </div>
      </>
    ),
    specs: (
      <>
        <ul className="divide-y divide-border">
          {rules.specs.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <select
                aria-label={t('specs.about')}
                value={s.k}
                onChange={(e) => setSpec(i, { k: e.target.value as SpecialRule['k'] })}
                className={FIELD}
              >
                {SPECIAL_KINDS.map((k) => <option key={k} value={k}>{t(`specs.kinds.${k}`)}</option>)}
              </select>
              {t('specs.is')}
              <Input
                aria-label={t('specs.value')}
                value={s.v}
                maxLength={80}
                placeholder={t('specs.placeholder')}
                onChange={(e) => setSpec(i, { v: e.target.value })}
                className="h-11 min-w-0 flex-1 basis-20"
              />
              <Button
                variant="ghost"
                size="icon"
                className="size-11 text-destructive"
                aria-label={t('specs.delete')}
                onClick={() => set({ specs: rules.specs.filter((_, n) => n !== i) })}
              >
                <X className="size-4" />
              </Button>
              <span className="flex w-full items-center gap-2">
                {t('specs.to')}
                {personSelect(t('specs.to'), s.to, (to) => setSpec(i, { to }))}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            className="h-11"
            disabled={rules.specs.length >= 50 || live.length === 0}
            onClick={() => set({ specs: [...rules.specs, { k: 'Service', v: '', to: (gets[0] ?? live[0]).user_id }] })}
          >
            <Plus className="size-4" />
            {t('specs.add')}
          </Button>
          <span className="min-w-0 flex-1 basis-52 text-xs text-muted-foreground">{t('specs.note')}</span>
        </div>
      </>
    ),
  };
  const icons: Record<Section, LucideIcon> = {
    when: Bot,
    how: ArrowLeftRight,
    who: UsersRound,
    hours: Clock,
    late: Zap,
    back: UserRound,
    pass: Send,
    specs: Route,
  };

  return (
    <div className="space-y-4">
      <label className="flex cursor-pointer items-center gap-4 rounded-2xl border border-border bg-card px-4 py-3">
        <span className="min-w-0 flex-1">
          <strong className="block text-sm font-semibold text-foreground">{t('switch')}</strong>
          <span className="text-xs text-muted-foreground">{t(enabled ? 'isOn' : 'isOff')}</span>
        </span>
        <Switch
          aria-label={t('switch')}
          checked={enabled}
          disabled={busy}
          onCheckedChange={(on) => void save(on, full, t(on ? 'turnedOn' : 'turnedOff'))}
        />
      </label>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-full divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card lg:basis-96">
          {(Object.keys(icons) as Section[]).map((key) => {
            const Icon = icons[key];
            const on = open === key;
            return (
              <section key={key}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={on}
                    onClick={() => setOpen(on ? null : key)}
                    className="flex min-h-16 w-full items-center gap-3.5 px-4 py-2 text-left hover:bg-muted/40"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">{t(`${key}.title`)}</span>
                      <span className="block text-xs text-muted-foreground">{summary[key]}</span>
                    </span>
                    <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', on && 'rotate-90')} />
                  </button>
                </h3>
                {on && <div className="px-4 pt-1 pb-4">{bodies[key]}</div>}
              </section>
            );
          })}
        </div>
        <NextLead rules={full} members={crew} />
      </div>

      <div className="sticky -bottom-4 z-10 flex flex-wrap justify-end gap-2 bg-background py-3 sm:-bottom-6">
        <Button
          variant="outline"
          className="h-11"
          disabled={busy}
          onClick={() => {
            // Who is on leave or gets no leads is not a rule to reset.
            set({
              ...RECOMMENDED,
              tz: rules.tz,
              people: Object.fromEntries(
                crew.map((m) => [
                  m.user_id,
                  { ...personRule(RECOMMENDED, m.user_id, m.role), st: full.people[m.user_id].st },
                ]),
              ),
            });
            toast.success(t('recommended'));
          }}
        >
          {t('useRecommended')}
        </Button>
        <Button className="h-11 min-w-28" disabled={busy || !dirty} onClick={() => void save(enabled, full, t('saved'))}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {t('save')}
        </Button>
      </div>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm text-foreground">
      <span className="min-w-0 flex-1 basis-40">{label}</span>
      {children}
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-13 cursor-pointer items-center justify-between gap-3 text-sm text-foreground">
      {label}
      <Switch aria-label={label} checked={on} onCheckedChange={onChange} />
    </label>
  );
}

const Unit = ({ children }: { children: ReactNode }) => (
  <span className="w-12 text-xs text-muted-foreground">{children}</span>
);

function Small({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span aria-hidden className="mb-1 block text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** A whole number. While typing it may be empty; leaving the box puts the last good one back. */
function Count({
  label,
  value,
  onChange,
  min = 0,
  max = 100000,
  className,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => setText(null)}
      className={cn(FIELD, 'w-20', className)}
    />
  );
}
