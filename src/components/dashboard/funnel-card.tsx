'use client'

import { useFormatter, useTranslations } from 'next-intl'

import { MetaIcon } from '@/components/inbox/row-icons'
import { formatCurrency } from '@/lib/currency'
import { percent, type Board } from '@/lib/dashboard/board'
import { Hint, Panel } from './chart-parts'

/** More steps than this do not fit side by side. */
const SIDE_BY_SIDE = 6

export function FunnelCard({ funnel, currency }: { funnel: Board['funnel']; currency: string }) {
  const t = useTranslations('Dashboard.board.funnel')
  const format = useFormatter()
  const { stages, asides, sales } = funnel
  const first = stages[0]?.count ?? 0
  const shade = (i: number) => (stages.length > 1 ? 0.35 + (0.65 * i) / (stages.length - 1) : 1)
  // Half of the drawing's height; an empty stage stays a thin line.
  const half = (count: number) => (first ? Math.max(1, (count / first) * 50) : 1)

  return (
    <Panel
      title={t('title')}
      className="lg:col-span-2"
      aside={
        <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
          {asides.map((s) => (
            <span key={s.id}>
              {s.name} <b className="text-foreground tabular-nums">{format.number(s.count)}</b>
            </span>
          ))}
          {sales > 0 ? (
            <span>
              {t('sales')} <b className="text-foreground tabular-nums">{formatCurrency(sales, currency)}</b>
            </span>
          ) : null}
        </p>
      }
    >
      {stages.length > SIDE_BY_SIDE ? (
        <ol className="flex flex-col gap-2.5">
          {stages.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3 text-sm">
              <span className="w-32 shrink-0 truncate text-muted-foreground">{s.name}</span>
              <span className="h-5 min-w-0 flex-1">
                <span
                  className="block h-full min-w-0.5 rounded bg-primary"
                  style={{ width: `${percent(s.count, first)}%`, opacity: shade(i) }}
                />
              </span>
              <strong className="w-12 text-right tabular-nums">{format.number(s.count)}</strong>
              <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                {percent(s.count, first)}%
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="flex min-h-52 flex-1">
          {stages.map((s, i) => {
            const a = half(s.count)
            const b = half(stages[i + 1]?.count ?? s.count)
            const moved = i ? percent(s.count, stages[i - 1].count) : 100
            return (
              <li key={s.id} className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="pr-1.5">
                  <p className="truncate text-xs text-muted-foreground" title={s.name}>{s.name}</p>
                  <p className="mt-1 text-3xl leading-none font-semibold tracking-tight tabular-nums">{format.number(s.count)}</p>
                </div>
                <Hint text={t('hint', { stage: s.name, count: s.count })} className="block min-h-28 flex-1">
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="block size-full" aria-hidden>
                    <path
                      d={`M0 ${50 - a} L62 ${50 - a} C82 ${50 - a} 80 ${50 - b} 99 ${50 - b} L99 ${50 + b} C80 ${50 + b} 82 ${50 + a} 62 ${50 + a} L0 ${50 + a} Z`}
                      fill="var(--primary)"
                      fillOpacity={shade(i)}
                    />
                  </svg>
                </Hint>
                <div className="min-h-9 pr-1.5 text-xs text-muted-foreground">
                  {i ? t('movedOn', { percent: moved }) : t('allNew')}
                  {s.event ? (
                    <span className="flex items-center gap-1 truncate text-[#1f5fb8] dark:text-[#7db4f5]" title={t('sends', { event: s.event })}>
                      <MetaIcon className="size-3.5 shrink-0" />
                      <span className="truncate">{s.event}</span>
                    </span>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Panel>
  )
}
