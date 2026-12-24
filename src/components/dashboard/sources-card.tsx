'use client'

import { useFormatter, useTranslations } from 'next-intl'

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon'
import { percent, type SourceResult } from '@/lib/dashboard/board'
import { COLOR, Legend, Panel, SplitBar } from './chart-parts'

const RESULTS = ['won', 'talking', 'lost'] as const
const RESULT_COLOR = { won: COLOR.won, talking: COLOR.talking, lost: COLOR.rest }

/** What became of the new leads of each source. */
export function SourcesCard({ results }: { results: SourceResult[] }) {
  const t = useTranslations('Dashboard.board.sources')
  const tSource = useTranslations('Contacts.sources')
  const format = useFormatter()
  const total = (r: SourceResult) => r.won + r.talking + r.lost
  const most = Math.max(...results.map(total), 1)

  return (
    <Panel title={t('title')}>
      {results.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t('none')}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2.5">
            {results.map((r) => (
              <li key={r.source} className="flex items-center gap-3 text-sm">
                <span aria-hidden className="inline-flex">
                  <LeadSourceIcon source={r.source} />
                </span>
                <span className="w-24 shrink-0 truncate text-muted-foreground">{tSource(r.source)}</span>
                <span className="min-w-0 flex-1">
                  <SplitBar
                    width={Math.max(8, percent(total(r), most))}
                    parts={RESULTS.map((k) => ({
                      key: k,
                      value: r[k],
                      color: RESULT_COLOR[k],
                      hint: `${tSource(r.source)}, ${t(k)}: ${format.number(r[k])}`,
                    }))}
                  />
                </span>
                <span className="w-10 text-right text-xs text-muted-foreground tabular-nums" title={t('rate')}>
                  {percent(r.won, total(r))}%
                </span>
              </li>
            ))}
          </ul>
          <Legend className="mt-auto" items={RESULTS.map((k) => ({ color: RESULT_COLOR[k], label: t(k) }))} />
        </>
      )}
    </Panel>
  )
}
