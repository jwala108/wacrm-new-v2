'use client'

import { useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { formatCurrency } from '@/lib/currency'
import { percent, type Board } from '@/lib/dashboard/board'
import type { Today } from '@/lib/dashboard/today'
import { createClient } from '@/lib/supabase/client'

/** More steps than this do not fit side by side. */
const SIDE_BY_SIDE = 6

/** The way of a lead through the stages, each in its own colour from Settings. */
export function StageRow({
  funnel,
  today,
  currency,
  onStage,
  onGoal,
}: {
  funnel: Board['funnel']
  today: Today
  currency: string
  onStage: (step: number, name: string) => void
  onGoal: () => void
}) {
  const t = useTranslations('Dashboard.board.funnel')
  const format = useFormatter()
  const { stages, asides, sales } = funnel
  const first = stages[0]?.count ?? 0
  const color = (id: string) => today.colors[id] ?? 'var(--primary)'
  const customers = stages.length ? stages.find((s) => s.event === 'Purchase')?.count ?? null : null
  // Half of the drawing's height; an empty stage stays a thin line.
  const half = (count: number) => (first ? Math.max(1.5, (count / first) * 50) : 1.5)

  return (
    <section aria-label={t('title')}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold">{t('title')}</h2>
        <p className="text-[13px] text-muted-foreground">
          {asides.map((s) => `${s.name} ${format.number(s.count)}`).join(', ')}
        </p>
      </div>
      <div className="flex flex-col gap-6 lg:flex-row">
        {stages.length > SIDE_BY_SIDE ? (
          <ol className="flex min-w-0 flex-1 flex-col gap-1">
            {stages.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onStage(i + 1, s.name)}
                  className="flex w-full items-center gap-3 rounded-lg py-1.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="w-32 shrink-0 truncate text-muted-foreground">{s.name}</span>
                  <span className="h-4 min-w-0 flex-1">
                    <span className="block h-full min-w-0.5 rounded" style={{ width: `${percent(s.count, first)}%`, background: color(s.id) }} />
                  </span>
                  <strong className="w-12 text-right tabular-nums">{format.number(s.count)}</strong>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <ol className="flex min-w-0 flex-1">
            {stages.map((s, i) => {
              const a = half(s.count)
              const b = half(stages[i + 1]?.count ?? s.count)
              return (
                <li key={s.id} className="min-w-0 flex-1">
                  <button
                    type="button"
                    data-stage={s.name}
                    aria-label={t('open', { stage: s.name, count: s.count })}
                    onClick={() => onStage(i + 1, s.name)}
                    className="group flex w-full flex-col rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="flex w-full items-center gap-2 pr-2 text-sm text-muted-foreground">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: color(s.id) }} aria-hidden />
                      <span className="truncate" title={s.name}>{s.name}</span>
                    </span>
                    <strong className="text-3xl leading-tight font-semibold tracking-tight tabular-nums group-hover:underline sm:text-4xl">
                      {format.number(s.count)}
                    </strong>
                    <span className="min-h-10 pr-2 text-[13px] sm:min-h-5 sm:truncate text-muted-foreground">
                      {i ? t('movedOn', { percent: percent(s.count, stages[i - 1].count) }) : ''}
                    </span>
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="mt-3 block h-24 w-full" aria-hidden>
                      <path
                        d={`M0 ${50 - a} L60 ${50 - a} C82 ${50 - a} 80 ${50 - b} 100 ${50 - b} L100 ${50 + b} C80 ${50 + b} 82 ${50 + a} 60 ${50 + a} L0 ${50 + a} Z`}
                        fill={color(s.id)}
                        fillOpacity={0.5}
                      />
                    </svg>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
        <div className="grid shrink-0 grid-cols-2 content-between gap-5 lg:w-48 lg:grid-cols-1">
          <div>
            <p className="text-sm text-muted-foreground">{t('sales')}</p>
            <strong className="block text-3xl leading-tight font-semibold tracking-tight tabular-nums">{formatCurrency(sales, currency)}</strong>
            {customers !== null ? <p className="text-[13px] text-muted-foreground">{t('customers', { count: customers })}</p> : null}
          </div>
          <Goal goal={today.goal.goal} sold={today.goal.sold} currency={currency} onSaved={onGoal} />
        </div>
      </div>
    </section>
  )
}

function Goal({ goal, sold, currency, onSaved }: Today['goal'] & { currency: string; onSaved: () => void }) {
  const t = useTranslations('Dashboard.board.goal')
  const format = useFormatter()
  const { accountId, canEditSettings } = useAuth()
  const [draft, setDraft] = useState<string | null>(null)
  const month = format.dateTime(new Date(), { month: 'long' })

  async function save() {
    const next = draft ? Number(draft) : null
    setDraft(null)
    if (next === goal || (next !== null && !(next > 0))) return
    const { data, error } = await createClient().from('accounts').update({ sales_goal: next }).eq('id', accountId).select('id')
    if (error || !data?.length) toast.error(t('failed'))
    else onSaved()
  }

  if (draft !== null) {
    return (
      <form
        className="space-y-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label htmlFor="sales-goal" className="text-[13px] text-muted-foreground">{t('label', { month })}</label>
        <Input
          id="sales-goal"
          autoFocus
          inputMode="numeric"
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 12))}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
        />
      </form>
    )
  }
  if (goal === null) {
    return canEditSettings ? (
      <button type="button" onClick={() => setDraft('')} className="self-end text-left text-sm font-medium text-primary hover:underline">
        {t('set')}
      </button>
    ) : null
  }
  const reached = percent(sold, goal)
  const body = (
    <>
      <span className="flex justify-between text-[13px] text-muted-foreground">
        {t('label', { month })}
        <b className="text-foreground tabular-nums">{reached}%</b>
      </span>
      <span className="my-1.5 block h-2 overflow-hidden rounded-full bg-status-good/20">
        <span className="block h-full rounded-full bg-status-good" style={{ width: `${Math.min(100, reached)}%` }} />
      </span>
      <span className="block text-[13px] text-muted-foreground">
        {t('of', { sold: formatCurrency(sold, currency), goal: formatCurrency(goal, currency) })}
      </span>
    </>
  )
  return canEditSettings ? (
    <button type="button" title={t('change')} onClick={() => setDraft(String(goal))} className="block w-full self-end rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      {body}
    </button>
  ) : (
    <div className="self-end">{body}</div>
  )
}
