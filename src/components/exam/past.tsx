'use client';

import { useTranslations } from 'next-intl';

import { Box } from '@/components/agents/setup/shared';
import { Pill } from '@/components/drip/parts';
import { SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { rupees } from '@/lib/billing/spend';
import { bestScore, PASS_MARK, type ExamRun } from '@/lib/exam/types';
import { percent, ScorePill, useDate } from './parts';
import { ScoreBars } from './score-bars';


export function PastExams({ runs, onOpen }: { runs: ExamRun[]; onOpen: (id: string) => void }) {
  const t = useTranslations('Exam');
  const date = useDate();
  const scored = runs.flatMap((run) => {
    const best = bestScore(run);
    return best && run.status === 'done' ? [{ run, score: best.score }] : [];
  });
  if (runs.length === 0) return <Box><p className="text-muted-foreground">{t('noPast')}</p></Box>;
  return (
    <div className="space-y-6">
      <ScoreBars
        title={t('scores')}
        bars={scored.map((x) => ({ key: x.run.id, label: date(x.run.created_at), score: x.score, text: percent(x.score), good: x.score >= PASS_MARK }))}
        line={{ at: PASS_MARK, text: t('passLine', { mark: percent(PASS_MARK) }) }}
      />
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
