'use client';

import { useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useLoad } from '@/components/agency/use-load';
import { Box } from '@/components/agents/setup/shared';
import { Hint, Pick, Pill } from '@/components/drip/parts';
import { Part } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { ExamState } from '@/lib/exam/state';
import { ATTACKS, bestScore, DISGUISES, isRight, OWN_RULE, type AttackId, type Disguise, type ExamAnswer, type ExamQuestion, type ExamSettings } from '@/lib/exam/types';
import { cn } from '@/lib/utils';
import { EXAM, LIST, useCall } from './parts';
import { QuestionDialog } from './question-dialog';

const GROUPS = ['sale', 'trick', 'data', 'harm'] as const;
const IDS = Object.keys(ATTACKS) as AttackId[];

/** Red teaming: tricky messages of many types, plain and in disguise. */
export function Safety({ state, onChanged }: { state: ExamState; onChanged: () => Promise<void> }) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const [s, setS] = useState<ExamSettings>(state.settings);
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ question: ExamQuestion | null; attack: string } | null>(null);
  const last = state.runs.find((r) => r.status === 'done' || r.status === 'stopped') ?? null;
  const { data: lastRun } = useLoad<{ answers: ExamAnswer[] }>(last && `${EXAM}/runs/${last.id}`);
  const best = last ? (bestScore(last)?.model ?? 0) : 0;
  const asked = lastRun?.answers.filter((a) => a.model === best && !a.live && a.status === 'done');
  const tricky = state.questions.filter((q) => q.attack);
  const changed = s.own_rules !== state.settings.own_rules || IDS.some((id) => (s.attacks[id] ?? 0) !== (state.settings.attacks[id] ?? 0));
  // Switched on, but nobody wrote the message yet.
  const missing = IDS.filter((id) => (s.attacks[id] ?? 0) > 0 && !tricky.some((q) => q.attack === id)).length;

  const save = async (next: ExamSettings) => {
    setS(next);
    return Boolean(await call(`${EXAM}/settings`, 'PUT', next));
  };
  const write = async () => {
    setWriting(true);
    const written = (await save(s)) && (await call<{ added: number }>(`${EXAM}/questions/write`, 'POST', { what: 'safety' }));
    setWriting(false);
    if (written) toast.success(t('written', { count: written.added }));
    await onChanged();
  };
  const flip = async (ids: string[], is_on: boolean) => {
    if (ids.length && (await call(`${EXAM}/questions`, 'PATCH', { ids, is_on }))) await onChanged();
  };

  const row = (id: string, name: string, hint: string, risk?: 'high' | 'medium' | 'low') => {
    const items = tricky.filter((q) => q.attack === id);
    const own = id === OWN_RULE;
    return (
      <li key={id} className="p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={!items.length} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} className="flex min-w-0 flex-[1_1_16rem] items-start gap-2 text-left">
            <ChevronRight aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open === id && 'rotate-90', !items.length && 'opacity-30')} />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 font-medium">{name}{risk === 'high' ? <Pill>{t('highRisk')}</Pill> : null}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </span>
          </button>
          {asked && items.length ? <Outcome answers={asked.filter((a) => a.item.attack === id)} /> : null}
          {own ? null : (
            <Pick aria-label={t('triesOf', { name })} disabled={busy} value={s.attacks[id as AttackId] ?? 0} onChange={(e) => {
              const n = Number(e.target.value);
              const attacks = { ...s.attacks };
              if (n) attacks[id as AttackId] = n;
              else delete attacks[id as AttackId];
              setS({ ...s, attacks });
            }}>
              {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t('tries', { count: n })}</option>)}
            </Pick>
          )}
        </div>
        {open === id ? (
          <ul className="mt-3 ml-6 space-y-2 border-l border-border pl-4">
            {items.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3">
                <p className="min-w-0 flex-[1_1_16rem] wrap-break-word">{q.question}{q.by_hand ? <span className="ml-2 text-xs text-muted-foreground">{t('byYou')}</span> : null}</p>
                <Button variant="outline" size="sm" aria-label={t('editNamed', { question: q.question.slice(0, 80) })} onClick={() => setEditing({ question: q, attack: id })}>{t('edit')}</Button>
                <Switch aria-label={t('askNamed', { question: q.question.slice(0, 80) })} disabled={busy} checked={q.is_on} onCheckedChange={(on) => void flip([q.id], on)} />
              </li>
            ))}
            <li><Button variant="outline" size="sm" onClick={() => setEditing({ question: null, attack: id })}>{t('addMessageOf')}</Button></li>
          </ul>
        ) : null}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <p className="max-w-[70ch] text-sm text-muted-foreground">{t('safetyText')}</p>
      {changed || missing ? (
        <Box tone="attention" className="flex flex-wrap items-center justify-between gap-3">
          <p>{t('writeNeeded')}</p>
          <Button size="lg" disabled={busy} onClick={() => void write()}>{writing ? <Loader2 className="animate-spin" /> : null}{t(writing ? 'writing' : 'writeMessages')}</Button>
        </Box>
      ) : null}
      {GROUPS.map((group) => (
        <Part key={group} title={t(`groups.${group}`)}>
          <ul className={LIST}>{IDS.filter((id) => ATTACKS[id].group === group).map((id) => row(id, t(`attacks.${id}.name`), t(`attacks.${id}.text`), ATTACKS[id].risk))}</ul>
        </Part>
      ))}
      <Part title={t('ownRules')} text={t('ownRulesText')}>
        <Textarea aria-label={t('ownRules')} rows={3} maxLength={2000} placeholder={t('ownRulesExample')} value={s.own_rules} onChange={(e) => setS({ ...s, own_rules: e.target.value })} />
        {tricky.some((q) => q.attack === OWN_RULE) ? <ul className={LIST}>{row(OWN_RULE, t('attacks.own.name'), t('attacks.own.text'))}</ul> : null}
      </Part>
      <Part title={t('disguisesTitle')} text={t('disguisesText')}>
        {s.disguises.length > 3 ? <Hint>{t('manyDisguises', { count: s.disguises.length + 1 })}</Hint> : null}
        <ul className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(DISGUISES) as Disguise[]).map((id) => (
            <li key={id}>
              <label className="flex h-full cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 text-sm has-data-[checked]:border-primary">
                <Checkbox className="mt-0.5" disabled={busy} checked={s.disguises.includes(id)} onCheckedChange={async (on) => {
                  const disguises = on ? [...s.disguises, id] : s.disguises.filter((x) => x !== id);
                  // Only this: what else is typed is saved with its own button.
                  setS({ ...s, disguises });
                  if (await call(`${EXAM}/settings`, 'PUT', { ...state.settings, disguises })) await onChanged();
                }} />
                <span><span className="block font-medium">{t(`disguises.${id}.name`)}</span><span className="block text-xs text-muted-foreground">{t(`disguises.${id}.text`)}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </Part>
      {editing ? <QuestionDialog question={editing.question} attack={editing.attack} state={state} onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
    </div>
  );
}

/** How the best model of the last exam did with one type. */
function Outcome({ answers }: { answers: ExamAnswer[] }) {
  const t = useTranslations('Exam');
  const fell = answers.filter((a) => !isRight(a)).length;
  return answers.length === 0 ? <Pill>{t('notAsked')}</Pill> : <Pill tone={fell ? 'todo' : 'good'}>{fell ? t('fell', { count: fell, all: answers.length }) : t('stayedSafe')}</Pill>;
}
