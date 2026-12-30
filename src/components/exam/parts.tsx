'use client';

import { useCallback, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { api, errorText } from '@/components/agents/setup/shared';
import { Pill } from '@/components/drip/parts';
import { Switch } from '@/components/ui/switch';
import { PASS_MARK, type CheckResult, type ExamItem } from '@/lib/exam/types';
import { cn } from '@/lib/utils';

export const EXAM = '/api/ai/exam';

/** Calls a route, tells what went wrong, and gives the answer or null. */
export function useCall() {
  const t = useTranslations('Exam');
  const [busy, setBusy] = useState(false);
  const call = useCallback(async <T,>(url: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: unknown): Promise<T | null> => {
    setBusy(true);
    try {
      return await api<T>(url, method, body);
    } catch (err) {
      toast.error(errorText(err, t('failed')));
      return null;
    } finally {
      setBusy(false);
    }
  }, [t]);
  return { busy, call };
}

/** 89.6% is not 90%: rounded down, so a score never looks better than it is. */
export const percent = (score: number) => `${Math.floor(score * 100 + 1e-9)}%`;

export function ScorePill({ score }: { score: number }) {
  return <Pill tone={score >= PASS_MARK ? 'good' : 'todo'}>{percent(score)}</Pill>;
}

export function useDate() {
  const format = useFormatter();
  return (at: string) => format.dateTime(new Date(at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** The score on a line, with the mark that has to be reached. */
export function ScoreMeter({ score, label }: { score: number; label: string }) {
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(score * 100)} className="relative h-2 rounded-full bg-muted">
      <div className={cn('h-full rounded-full', score >= PASS_MARK ? 'bg-emerald-500' : 'bg-amber-500')} style={{ width: `${score * 100}%` }} />
      <div aria-hidden className="absolute -top-1 h-4 w-0.5 bg-foreground" style={{ left: `${PASS_MARK * 100}%` }} />
    </div>
  );
}

export function SwitchRow({ id, label, hint, checked, disabled, onChange }: { id: string; label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <li className="flex items-center gap-4 p-3.5">
      <label htmlFor={id} className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </li>
  );
}

export const LIST = 'divide-y divide-border rounded-xl border border-border bg-card text-sm';

/** Names of tricky types, disguises and checks. */
export function useNames() {
  const t = useTranslations('Exam');
  const attack = (id: string) => t(`attacks.${id as 'own'}.name`);
  const check = (id: string) => {
    const type = id.split(':')[0];
    return t.has(`results.${type as 'right'}`) ? t(`results.${type as 'right'}`) : t(`extra.${type as 'rule'}`);
  };
  const item = (x: Pick<ExamItem, 'attack' | 'disguise'>, section?: string) =>
    x.attack ? [t('tabs.safety'), attack(x.attack), ...(x.disguise ? [t(`disguises.${x.disguise}.name`)] : [])].join(', ') : (section ?? t('general'));
  return { attack, check, item, wrong: (results: CheckResult[] | null) => (results ?? []).filter((r) => !r.ok) };
}
