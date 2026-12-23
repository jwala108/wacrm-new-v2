'use client';

import { useTranslations } from 'next-intl';
import { Check, Loader2, Minus } from 'lucide-react';

import type { StageMode } from '@/lib/ai/stage-rules';
import { cn } from '@/lib/utils';

export interface Understanding {
  came_for: string;
  wants: string;
  /** False when no lead stage has a rule the agent may use. */
  has_rules: boolean;
  stages: {
    id: string;
    name: string;
    mode: StageMode;
    conditions: { text: string; met: boolean; quote: string | null }[];
  }[];
  decided_stage_id: string | null;
  second_check_agreed: boolean | null;
}

const metShare = (stage: Understanding['stages'][number]) =>
  stage.conditions.filter((c) => c.met).length / stage.conditions.length;

/** Next to the test chat: what the agent made of the customer. */
export function UnderstoodPanel({
  data,
  loading,
}: {
  data: Understanding | null;
  loading: boolean;
}) {
  const t = useTranslations('Agents.understood');
  // The stage that was decided on, else the one that is closest.
  const stage =
    data?.stages.find((s) => s.id === data.decided_stage_id) ??
    [...(data?.stages ?? [])]
      .sort((a, b) => metShare(b) - metShare(a))
      .find((s) => metShare(s) > 0) ??
    null;
  const decided = Boolean(stage && stage.id === data?.decided_stage_id);

  return (
    <section
      className="border-border bg-card rounded-xl border p-4 text-sm"
      aria-live="polite"
      aria-busy={loading}
    >
      <h2 className="text-foreground flex items-center gap-2 text-base font-semibold">
        {t('title')}
        {loading && (
          <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
        )}
      </h2>
      {!data ? (
        <p className="text-muted-foreground mt-2">{t('empty')}</p>
      ) : (
        <div className="mt-3 space-y-4">
          <dl className="divide-border border-border divide-y rounded-lg border">
            {(
              [
                [t('cameFor'), data.came_for],
                [t('wants'), data.wants],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="p-3">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-foreground mt-0.5">
                  {value || t('notClear')}
                </dd>
              </div>
            ))}
          </dl>

          {!data.has_rules ? (
            <p className="text-muted-foreground">{t('noRules')}</p>
          ) : !stage ? (
            <p className="text-muted-foreground">{t('noStage')}</p>
          ) : (
            <div className="space-y-2">
              <h3 className="text-foreground font-semibold">
                {t('progress', {
                  stage: stage.name,
                  met: stage.conditions.filter((c) => c.met).length,
                  total: stage.conditions.length,
                })}
              </h3>
              <ul className="divide-border border-border divide-y rounded-lg border">
                {stage.conditions.map((c, i) => (
                  <li key={i} className="flex gap-2.5 p-3">
                    {c.met ? (
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    ) : (
                      <Minus className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p
                        className={cn(
                          c.met ? 'text-foreground' : 'text-muted-foreground'
                        )}
                      >
                        {c.text}
                        <span className="sr-only">
                          {' '}
                          ({c.met ? t('met') : t('notMet')})
                        </span>
                      </p>
                      {c.quote && (
                        <p className="text-muted-foreground break-words">
                          “{c.quote}”
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <div
                className={cn(
                  'rounded-lg border p-3',
                  decided && data.second_check_agreed
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-border bg-muted/40'
                )}
              >
                <p className="text-foreground font-medium">
                  {decided && data.second_check_agreed
                    ? stage.name
                    : t('noChange')}
                </p>
                <p className="text-muted-foreground mt-0.5">
                  {!decided
                    ? t('notYet')
                    : !data.second_check_agreed
                      ? t('secondNo')
                      : stage.mode === 'automatic'
                        ? t('wouldMark')
                        : t('wouldAsk')}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
