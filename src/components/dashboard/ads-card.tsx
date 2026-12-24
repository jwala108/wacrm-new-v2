'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { reportRows, type AdReport } from '@/lib/ads/report'
import { percent } from '@/lib/dashboard/board'
import { periodParam, type Period } from '@/lib/dashboard/period'
import { COLOR, Legend, Panel, SplitBar } from './chart-parts'
import { Skeleton } from './skeleton'

const SHOWN = 3

export function resultParts(
  row: { leads: number; won: number; lost: number },
  t: (key: 'won' | 'talking' | 'lost') => string,
) {
  const talking = row.leads - row.won - row.lost
  const part = (key: 'won' | 'talking' | 'lost', value: number, color: string) => ({
    key,
    value,
    color,
    hint: `${t(key)}: ${value} (${percent(value, row.leads)}%)`,
  })
  return [part('won', row.won, COLOR.won), part('talking', talking, COLOR.talking), part('lost', row.lost, COLOR.rest)]
}

export function ResultLegend() {
  const t = useTranslations('Dashboard.ads')
  return (
    <Legend
      items={[
        { color: COLOR.won, label: t('won') },
        { color: COLOR.talking, label: t('talking') },
        { color: COLOR.rest, label: t('lost') },
      ]}
    />
  )
}

export function AdsCard({ period, report, failed }: { period: Period; report: AdReport | null; failed: boolean }) {
  const t = useTranslations('Dashboard.ads')
  const rows = reportRows(report?.ads ?? [], 'ads').filter((r) => r.leads > 0).slice(0, SHOWN)
  const most = rows[0]?.leads ?? 1

  return (
    <Panel
      title={
        <Link href={`/dashboard/ads?range=${periodParam(period)}`} className="inline-flex items-center text-primary hover:underline">
          {t('cardTitle')}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      }
      aside={<ResultLegend />}
      className="md:col-span-2 lg:col-span-3"
    >
      {!report && !failed ? (
        <Skeleton className="h-32 w-full" />
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{failed ? t('loadFailed') : t('empty')}</p>
      ) : (
        <ul className="flex flex-1 flex-col justify-around gap-2.5">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center gap-3.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <p className="truncate font-medium">
                  {row.name ?? t('unknown.ad')}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {row.won ? t('converted', { percent: percent(row.won, row.leads) }) : t('noSales')}
                  </span>
                </p>
                <SplitBar className="h-5" width={Math.max(12, percent(row.leads, most))} parts={resultParts(row, t)} />
              </div>
              <p className="w-12 text-right">
                <strong className="block text-xl leading-none font-semibold tabular-nums">{row.leads}</strong>
                <span className="text-xs text-muted-foreground">{t('leads', { count: row.leads })}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
