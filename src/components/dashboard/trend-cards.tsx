'use client'

import { useFormatter, useTranslations } from 'next-intl'

import { browserTimeZone, localDate, percent, total, type Board } from '@/lib/dashboard/board'
import { cn } from '@/lib/utils'
import { Big, COLOR, Legend, Panel, SplitBar, StackedBars } from './chart-parts'
import { useFormatDuration } from './use-format-duration'

function useBarLabel(days: Board['days']) {
  const format = useFormatter()
  // next-intl writes in the server's zone unless told otherwise.
  const timeZone = browserTimeZone()
  return (start: string) =>
    format.dateTime(localDate(start), {
      timeZone,
      ...(days === 1 ? { hour: 'numeric' } : days <= 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }),
    })
}

function points(values: number[], slots: number, most: number): string {
  const x = (i: number) => (slots > 1 ? (i * 100) / (slots - 1) : 0)
  return values.map((v, i) => `${x(i).toFixed(1)} ${(98 - (v / most) * 92).toFixed(1)}`).join(' L')
}

export function NewLeadsCard({ board, now }: { board: Board; now: number }) {
  const t = useTranslations('Dashboard.board.leads')
  const format = useFormatter()
  const { leads, bars } = board
  const most = Math.max(...leads.now, ...leads.prev, 1)
  // Bars that have not come yet are not zero.
  const come = leads.now.slice(0, bars.filter((b) => localDate(b).getTime() <= now).length || 1)
  const line = points(come, bars.length, most)
  const end = line.slice(line.lastIndexOf('L') + 1).split(' ')[0]
  const change = leads.before ? Math.round((leads.total / leads.before - 1) * 100) : null
  const sources = [
    { key: 'meta', value: leads.sources.meta, color: COLOR.meta },
    { key: 'google', value: leads.sources.google, color: COLOR.google },
    { key: 'direct', value: leads.sources.direct, color: COLOR.direct },
    { key: 'added', value: leads.sources.added, color: COLOR.rest },
  ]

  return (
    <Panel title={t('title')}>
      <div className="flex items-baseline gap-2.5">
        <Big value={format.number(leads.total)} />
        {change !== null ? (
          <span
            className={cn('text-xs font-semibold', change < 0 ? 'text-muted-foreground' : 'text-[#0b6f0b] dark:text-status-good')}
            title={t('comparedWith', { count: leads.before })}
          >
            {change < 0 ? '▼' : '▲'} {Math.abs(change)}%
          </span>
        ) : null}
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={t('chart', { count: leads.total, before: leads.before })}
        className="h-20 w-full overflow-visible"
      >
        {come.length > 1 ? <path d={`M${line} L${end} 100 L0 100 Z`} fill="var(--primary)" fillOpacity={0.1} /> : null}
        <path
          d={`M${points(leads.prev, bars.length, most)}`}
          fill="none"
          className="stroke-muted-foreground/40"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={`M${line}${come.length > 1 ? '' : ` l0.1 0`}`}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <SplitBar
        className="mt-auto"
        parts={sources.map((s) => ({ ...s, hint: t('hint', { source: t(s.key), count: s.value }) }))}
      />
      <Legend
        items={sources.map((s) => ({
          color: s.color,
          label: leads.total ? `${t(s.key)} ${percent(s.value, leads.total)}%` : t(s.key),
        }))}
      />
    </Panel>
  )
}

export function RepliesCard({ board }: { board: Board }) {
  const t = useTranslations('Dashboard.board.replies')
  const label = useBarLabel(board.days)
  const duration = useFormatDuration()
  const { bot, you, botMinutes, youMinutes } = board.replies
  const all = total(bot) + total(you)
  const name = (who: 'bot' | 'you', minutes: number | null) =>
    minutes === null ? t(who) : t('in', { who: t(who), time: duration(minutes) })

  return (
    <Panel title={t('title')}>
      <Big value={all ? `${percent(total(bot), all)}%` : '0'} note={all ? t('byBot') : t('none')} />
      <StackedBars
        label={t('chart', { bot: total(bot), you: total(you) })}
        bars={board.bars.map((start, i) => ({
          key: start,
          label: label(start),
          hint: t('hint', { when: label(start), bot: bot[i], you: you[i] }),
          parts: [
            { value: bot[i], color: COLOR.bot },
            { value: you[i], color: COLOR.you },
          ],
        }))}
      />
      <Legend
        className="mt-auto"
        items={[
          { color: COLOR.bot, label: name('bot', botMinutes) },
          { color: COLOR.you, label: name('you', youMinutes) },
        ]}
      />
    </Panel>
  )
}

/** The rest is in Settings, and would push the card out of its row. */
const EVENTS_SHOWN = 3

export function EventsCard({ events }: { events: Board['events'] }) {
  const t = useTranslations('Dashboard.board.events')
  const format = useFormatter()
  const rows = events.slice(0, EVENTS_SHOWN)
  return (
    <Panel title={t('title')}>
      <Big value={format.number(total(events.map((e) => e.sent)))} note={t('reached')} />
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('none')}</p> : null}
      {rows.map((e) => (
        <div key={e.name} className="flex flex-col gap-1.5">
          <p className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium">{e.name}</span>
            {e.sent + e.failed > 0 ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {t('delivered', { percent: percent(e.sent, e.sent + e.failed) })}
              </span>
            ) : null}
          </p>
          <SplitBar
            parts={[
              { key: 'sent', value: e.sent, color: COLOR.sent, hint: `${t('sent')}: ${e.sent}` },
              { key: 'skipped', value: e.skipped, color: COLOR.rest, hint: `${t('skipped')}: ${e.skipped}` },
              { key: 'failed', value: e.failed, color: COLOR.bad, hint: `${t('failed')}: ${e.failed}` },
            ]}
          />
        </div>
      ))}
      <Legend
        className="mt-auto"
        items={[
          { color: COLOR.sent, label: t('sent') },
          { color: COLOR.rest, label: t('skipped') },
          { color: COLOR.bad, label: t('failed') },
        ]}
      />
    </Panel>
  )
}

export function PlanCard({ plan }: { plan: Board['plan'] }) {
  const t = useTranslations('Dashboard.board.plan')
  const format = useFormatter()
  return (
    <Panel
      title={t('title')}
      aside={
        <Legend
          items={[
            { color: COLOR.bad, label: t('late') },
            { color: COLOR.bot, label: t('auto') },
            { color: COLOR.you, label: t('you') },
          ]}
        />
      }
    >
      <StackedBars
        numbers="all"
        label={t('chart', { late: plan.late, planned: total(plan.days.map((d) => d.auto + d.you)) })}
        bars={[
          { key: 'late', label: t('late'), hint: t('hintLate', { count: plan.late }), parts: [{ value: plan.late, color: COLOR.bad }] },
          ...plan.days.map((d, i) => {
            const when = i === 0 ? t('today') : format.dateTime(localDate(d.date), { weekday: 'short', timeZone: browserTimeZone() })
            return {
              key: d.date,
              label: when,
              hint: t('hint', { when, auto: d.auto, you: d.you }),
              parts: [
                { value: d.auto, color: COLOR.bot },
                { value: d.you, color: COLOR.you },
              ],
            }
          }),
        ]}
      />
    </Panel>
  )
}
