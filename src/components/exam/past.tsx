'use client';

import { useTranslations } from 'next-intl';

import { Box } from '@/components/agents/setup/shared';
import { Pill } from '@/components/drip/parts';
import { SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { rupees } from '@/lib/billing/spend';
import { bestScore, PASS_MARK, type ExamRun } from '@/lib/exam/types';
import { cn } from '@/lib/utils';
import { percent, ScorePill, useDate } from './parts';

/** Bars that fit on a phone. */
const SHOWN = 10;

export function PastExams({ runs, onOpen }: { runs: ExamRun[]; onOpen: (id: string) => void }) {
  const t = useTranslations('Exam');
  const date = useDate();
  const scored = runs.flatMap((run) => {
    const best = bestScore(run);
    return best && run.status === 'done' ? [{ run, score: best.score }] : [];
  }).slice(0, SHOWN).reverse();
  if (runs.length === 0) return <Box><p className="text-muted-foreground">{t('noPast')}</p></Box>;
  return (
    <div className="space-y-6">
      {scored.length > 1 ? (
        <Box className="space-y-3">
          <h3 className="text-sm font-semibold">{t('scores')}</h3>
          <div role="img" aria-label={scored.map((x) => `${date(x.run.created_at)}: ${percent(x.score)}`).join('; ')} className="relative flex h-40 items-end gap-2 border-b border-border sm:gap-4">
            <div className="absolute inset-x-0 border-t border-dashed border-foreground/50" style={{ bottom: `${PASS_MARK * 100}%` }}>
              <span className="absolute right-0 -top-5 bg-card pl-1 text-xs text-muted-foreground">{t('passLine', { mark: percent(PASS_MARK) })}</span>
            </div>
            {scored.map((x) => (
              <div key={x.run.id} className={cn('relative w-full max-w-14 rounded-t-md', x.score >= PASS_MARK ? 'bg-emerald-500' : 'bg-amber-500')} style={{ height: `${Math.max(x.score * 100, 2)}%` }}>
                <span className={cn('absolute inset-x-0 text-center text-xs font-semibold', x.score > 0.2 ? 'top-1 text-black' : '-top-5')}>{percent(x.score)}</span>
              </div>
            ))}
          </div>
        </Box>
      ) : null}
      <SpendTable
        head={[t('exam'), t('col.models'), t('col.score'), t('col.cost'), ' ']}
        lines={runs.map((run) => {
          const best = bestScore(run);
          return {
            key: run.id,
            name: date(run.created_at),
            note: t(run.is_draft ? (run.with_live ? 'draftAndLive' : 'draftText') : 'liveText'),
            cells: [
              <span key="models" className="whitespace-normal">{run.models.map((m) => m.name).join(', ')}</span>,
              run.status !== 'done' ? <Pill key="state">{t(run.status === 'failed' ? 'didNotWork' : 'wasStopped')}</Pill> : best ? <ScorePill key="score" score={best.score} /> : '–',
              rupees(run.scores.reduce((n, s) => n + (s.cost ?? 0), 0)),
              <Button key="open" variant="outline" size="sm" aria-label={t('openExam', { at: date(run.created_at) })} onClick={() => onOpen(run.id)}>{t('open')}</Button>,
            ],
          };
        })}
      />
    </div>
  );
}
