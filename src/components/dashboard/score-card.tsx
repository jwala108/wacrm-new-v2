'use client'

import { useFormatter, useTranslations } from 'next-intl'

import { percent, type ScoreResult } from '@/lib/dashboard/board'
import { COLOR, Legend, Panel, SplitBar } from './chart-parts'

const RESULTS = ['won', 'talking', 'lost'] as const
const RESULT_COLOR = { won: COLOR.won, talking: COLOR.talking, lost: COLOR.rest }

/** Whether hot leads really become customers more often than cold ones. */
export function ScoreCard({ results }: { results: ScoreResult[] }) {
  const t = useTranslations('Dashboard.board.scores')
  const tResult = useTranslations('Dashboard.board.sources')
  const tHeat = useTranslations('LeadScore.heat')
  const format = useFormatter()
  const total = (r: ScoreResult) => r.won + r.talking + r.lost
  const most = Math.max(...results.map(total), 1)
  return (
    <Panel title={t('title')}>
      {results.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t('none')}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2.5">
            {results.map((r) => (
              <li key={r.heat} className="flex items-center gap-3 text-sm">
                <span className="w-16 shrink-0 text-muted-foreground">{tHeat(r.heat)}</span>
                <span className="min-w-0 flex-1">
                  <SplitBar
                    width={Math.max(8, percent(total(r), most))}
                    parts={RESULTS.map((k) => ({
                      key: k,
                      value: r[k],
                      color: RESULT_COLOR[k],
                      hint: `${tHeat(r.heat)}, ${tResult(k)}: ${format.number(r[k])}`,
                    }))}
                  />
                </span>
                <span className="w-10 text-right text-xs text-muted-foreground tabular-nums" title={tResult('rate')}>
                  {percent(r.won, total(r))}%
                </span>
              </li>
            ))}
          </ul>
          <Legend className="mt-auto" items={RESULTS.map((k) => ({ color: RESULT_COLOR[k], label: tResult(k) }))} />
        </>
      )}
    </Panel>
  )
}
