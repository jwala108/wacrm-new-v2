'use client';

import { useTranslations } from 'next-intl';

import { Box } from '@/components/agents/setup/shared';
import { Pill } from '@/components/drip/parts';
import { useDate } from '@/components/exam/parts';
import { ScoreBars } from '@/components/exam/score-bars';
import { SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { rupees } from '@/lib/billing/spend';
import { change, GOOD, runScore, type LabRun } from '@/lib/lab/types';
import { LabPill } from './parts';

export function PastRuns({ runs, onOpen }: { runs: LabRun[]; onOpen: (id: string) => void }) {
  const t = useTranslations('Lab');
  const date = useDate();
  if (runs.length === 0) return <Box><p className="text-muted-foreground">{t('noPast')}</p></Box>;
  const finished = runs.filter((r) => r.status === 'done' && r.scores.length);
  return (
    <div className="space-y-6">
      <ScoreBars
        title={t('scores')}
        bars={finished.map((run) => {
          const score = runScore(run)!;
          return { key: run.id, label: date(run.created_at), score: score / 100, text: String(score), good: score >= GOOD };
        })}
      />
      <SpendTable
        head={[t('oneRun'), t('tabs.customers'), t('score'), t('change'), t('costHead'), ' ']}
        lines={runs.map((run) => {
          const score = runScore(run);
          const points = run.status === 'done' ? change(run, finished[finished.indexOf(run) + 1]) : null;
          return {
            key: run.id,
            name: date(run.created_at),
            note: `${t(run.is_draft ? 'draftText' : 'liveText')}, ${t(`languages.${run.language}`)}`,
            cells: [
              run.scores.length,
              run.status !== 'done' ? <Pill key="state">{t(run.status === 'failed' ? 'didNotWork' : 'wasStopped')}</Pill> : score === null ? '–' : <LabPill key="score" score={score} />,
              points === null ? '–' : `${points > 0 ? '+' : ''}${points}`,
              rupees(run.cost),
              <Button key="open" variant="outline" size="sm" aria-label={t('openRun', { at: date(run.created_at) })} onClick={() => onOpen(run.id)}>{t('open')}</Button>,
            ],
          };
        })}
      />
    </div>
  );
}
