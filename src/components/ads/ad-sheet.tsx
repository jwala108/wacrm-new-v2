'use client'

import { useTranslations } from 'next-intl'

import { Skeleton } from '@/components/dashboard/skeleton'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { NUMBER_GROUPS, type AdReport, type NumberKey, type ReportRow } from '@/lib/ads/report'
import { percent } from '@/lib/dashboard/board'
import type { Days } from '@/lib/dashboard/period'
import { Bar, useAdPeople } from './people-and-time'

/** Every number of one ad, and the ages of those who clicked. */
export function AdSheet({ row, days, stages, money, number, onClose }: {
  row: ReportRow | null
  days: Days
  stages: AdReport['stages']
  money: (value: number) => string
  number: (row: ReportRow, key: NumberKey) => string
  onClose: () => void
}) {
  const t = useTranslations('Dashboard.ads')
  const line = (name: string, value: React.ReactNode) => (
    <div key={name} className="flex justify-between gap-4 py-1.5">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  )
  return (
    <Sheet open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto">
        {row ? (
          <>
            <SheetHeader className="border-b border-border">
              <SheetTitle>{row.name ?? t('unknown.ad')}</SheetTitle>
              <SheetDescription>
                {row.spend === null ? t('leadCount', { count: row.leads }) : t('spentAmount', { amount: money(row.spend) })}
              </SheetDescription>
            </SheetHeader>
            <div className="divide-y divide-border px-4 *:py-4">
              {(Object.keys(NUMBER_GROUPS) as (keyof typeof NUMBER_GROUPS)[]).map((group) => (
                <section key={group}>
                  <h3 className="mb-1 font-semibold">{t(`section.${group}`)}</h3>
                  <dl>
                    {NUMBER_GROUPS[group].map((n) => line(t(`number.${n}`), number(row, n)))}
                    {group === 'wrote' ? stages.map((s, i) => line(s.name, row.reached[i])) : null}
                  </dl>
                </section>
              ))}
              {row.numbers ? <Ages ad={row.ads[0].id} days={days} /> : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Ages({ ad, days }: { ad: string; days: Days }) {
  const t = useTranslations('Dashboard.ads')
  const rows = useAdPeople('age', days, ad)
  const clicks = Array.isArray(rows) ? rows.reduce((n, r) => n + r.clicks, 0) : 0
  return (
    <section>
      <h3 className="mb-2 font-semibold">{t('section.ages')}</h3>
      {rows === null ? (
        <Skeleton className="h-24" />
      ) : rows === 'failed' || !clicks ? (
        <p className="text-muted-foreground">{t(rows === 'failed' ? 'peopleFailed' : 'noClicks')}</p>
      ) : (
        [...rows].sort((a, b) => a.key.localeCompare(b.key)).map((r) => (
          <div key={r.key} className="flex items-center gap-3 py-1.5">
            <span className="w-14 text-muted-foreground">{r.key.replace('-', '–')}</span>
            <Bar share={percent(r.clicks, clicks)} />
            <span className="w-10 text-right font-medium tabular-nums">{percent(r.clicks, clicks)}%</span>
          </div>
        ))
      )}
    </section>
  )
}
