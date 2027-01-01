'use client'

import Link from 'next/link'
import { useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { buttonVariants, Button } from '@/components/ui/button'
import { browserTimeZone, type Board } from '@/lib/dashboard/board'
import { readLater, writeLater, type Today, type TodayItem } from '@/lib/dashboard/today'
import { dayInZone } from '@/lib/days'
import { usePersonKey } from '@/hooks/use-auth'
import { useView } from '@/hooks/use-view'
import { hrefClosed } from '@/lib/features/view'
import { cn } from '@/lib/utils'
import { useFormatDuration } from './use-format-duration'
import { FEATURE_HREF, useHas } from './works-row'

const TOP = 3
const DOT = { red: 'bg-status-critical', amber: 'bg-status-warning', green: 'bg-status-good' }

/** The three most urgent things, each with the number behind it and one button. */
export function TodayList({
  items,
  board,
  today,
  now,
  money,
  onHot,
}: {
  items: TodayItem[]
  board: Board
  today: Today
  now: number
  money: (value: number) => string
  onHot: () => void
}) {
  const t = useTranslations('Dashboard.board.today')
  const tWorks = useTranslations('Dashboard.board.works')
  const duration = useFormatDuration()
  const has = useHas()
  const { closed } = useView()
  const day = dayInZone(new Date(now), browserTimeZone())
  const person = usePersonKey()
  const [off, setOff] = useState(() => readLater(day, person))
  const [every, setEvery] = useState(false)

  const waited = (since: string | null) => duration(Math.max(1, Math.round((now - Date.parse(since ?? '')) / 60_000)))
  const put = (ids: string[]) => {
    setOff(ids)
    writeLater(ids, day, person)
  }

  const text = (item: TodayItem): { title: string; why: string; act: string; href?: string } => {
    switch (item.kind) {
      case 'stop': {
        const name = item.feature === 'whatsapp' ? 'WhatsApp' : tWorks(`${item.feature}.name`)
        return {
          title: t('stop.title', { name }),
          why: t(`stop.${item.feature}`),
          act: t('stop.act'),
          href: item.feature === 'bot' ? '/inbox?filter=help' : FEATURE_HREF[item.feature],
        }
      }
      case 'late': {
        const longest = t('late.why', { name: today.waiting.name || t('someone'), time: waited(today.waiting.since) })
        const usual = board.replies.youMinutes
        return {
          title: t('late.title', { count: today.waiting.count }),
          why: usual === null ? longest : `${longest} ${t('late.usual', { time: duration(usual) })}`,
          act: t('late.act'),
          href: '/inbox?filter=reply',
        }
      }
      case 'hot': {
        const oldest = [...today.hot.leads].sort((a, b) => a.since.localeCompare(b.since))[0]
        return {
          title: t('hot.title', { count: today.hot.count }),
          why: oldest ? t('hot.why', { name: oldest.name || t('someone'), score: oldest.score, time: waited(oldest.since) }) : '',
          act: t('hot.act'),
        }
      }
      case 'needs':
        return { title: t('needs.title', { count: today.needs }), why: t('needs.why'), act: t('needs.act'), href: '/tasks?tab=needs-you' }
      case 'overdue':
        return {
          title: t('overdue.title', { count: today.overdue.count }),
          why: t('overdue.why', { time: waited(today.overdue.since) }),
          act: t('overdue.act'),
          href: '/tasks',
        }
      case 'few':
        return {
          title: t('few.title', { stage: item.stage }),
          why: t('few.why', { now: item.now, of: item.of, before: item.before, ofBefore: item.ofBefore }),
          act: t('few.act'),
          href: '/contacts',
        }
      default: {
        const { stage, count, spend, target } = item
        return {
          title: t(`${item.kind}.title`, { ad: item.ad }),
          why: count
            ? t(`${item.kind}.why`, { stage, cost: money(spend / count), target: money(target) })
            : t('cost.none', { stage, cost: money(spend), target: money(target) }),
          act: t(`${item.kind}.act`),
          href: FEATURE_HREF.adReport,
        }
      }
    }
  }

  const mine = items.filter((i) =>
    i.kind === 'stop' ? has(i.feature)
    : i.kind === 'hot' ? has('score')
    : 'target' in i ? has('adReport')
    : true)
  const left = mine.filter((i) => !off.includes(i.id))
  const hidden = mine.length - left.length
  const shown = every ? left : left.slice(0, TOP)

  return (
    <section aria-label={t('title')}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2.5">
        <h2 className="text-[15px] font-semibold">{t('title')}</h2>
        {left.length > TOP ? (
          <button type="button" onClick={() => setEvery(!every)} className="text-sm font-medium text-primary hover:underline">
            {every ? t('top') : t('more', { count: left.length - TOP })}
          </button>
        ) : null}
      </div>
      {left.length === 0 ? (
        <div className="flex items-center gap-3 border-b border-border py-4">
          <CircleCheck className="size-5 text-status-good" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{hidden ? t('putOff') : t('fine')}</p>
            <p className="text-sm text-muted-foreground">{hidden ? t('putOffNote') : t('fineNote')}</p>
          </div>
          {hidden ? (
            <Button variant="outline" onClick={() => put([])}>{t('back')}</Button>
          ) : null}
        </div>
      ) : (
        <ul>
          {shown.map((item) => {
            const { title, why, act, href } = text(item)
            return (
              <li key={item.id} data-item={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3.5 sm:flex-nowrap">
                <span className={cn('size-2 shrink-0 rounded-full', DOT[item.tone])} aria-hidden />
                <div className="min-w-0 flex-1 basis-[80%] sm:basis-0">
                  <p className="font-medium">{title}</p>
                  <p className="text-sm text-muted-foreground">{why}</p>
                </div>
                <button
                  type="button"
                  onClick={() => put([...off, item.id])}
                  aria-label={t('laterLabel', { title })}
                  className="ml-6 rounded px-1 text-sm text-muted-foreground hover:text-foreground hover:underline sm:ml-0"
                >
                  {t('later')}
                </button>
                {href && hrefClosed(closed, href) ? null : href ? (
                  <Link href={href} className={cn(buttonVariants({ variant: 'outline' }), 'min-w-32')}>{act}</Link>
                ) : (
                  <Button variant="outline" className="min-w-32" onClick={onHot}>{act}</Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
