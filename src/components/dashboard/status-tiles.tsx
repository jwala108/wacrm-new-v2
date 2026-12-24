'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { AlarmClock, Bot, CircleAlert, CircleCheck, CircleMinus, MessageCircle } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { MetaIcon } from '@/components/inbox/row-icons'
import { browserTimeZone, percent, type BoardStatus, type Health } from '@/lib/dashboard/board'
import type { PhoneHealth } from '@/lib/whatsapp/phone-health'
import { cn } from '@/lib/utils'

const ICON_CLASS: Record<Health, string> = {
  good: 'bg-status-good/12 text-status-good',
  bad: 'bg-status-critical/15 text-status-critical',
  off: 'bg-muted text-muted-foreground',
}
const FILL: Record<Health, string> = {
  good: 'bg-status-good',
  bad: 'bg-status-critical',
  off: 'bg-muted-foreground/40',
}
const MARK = { good: CircleCheck, bad: CircleAlert, off: CircleMinus }

function Tile({
  name,
  word,
  health,
  href,
  icon,
  meter,
  left,
  right,
}: {
  name: string
  word: string
  health: Health
  href: string
  icon: ReactNode
  meter: ReactNode
  left: string
  right?: string
}) {
  const Mark = MARK[health]
  return (
    <Link
      href={href}
      data-health={health}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-xl bg-card px-4 py-3.5 text-foreground ring-1 ring-foreground/10 transition-colors hover:bg-card-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        health === 'bad' && 'bg-status-critical/8 ring-status-critical/40 hover:bg-status-critical/12',
      )}
    >
      <span className="flex items-center gap-2.5">
        <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', ICON_CLASS[health])}>{icon}</span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-xs text-muted-foreground">{name}</span>
          <strong className="block truncate text-[15px] font-semibold">{word}</strong>
        </span>
        <Mark
          aria-hidden
          className={cn(
            'size-5 shrink-0',
            health === 'good' ? 'text-status-good' : health === 'bad' ? 'text-status-critical' : 'text-muted-foreground',
          )}
        />
      </span>
      <span className="flex h-5 items-end">{meter}</span>
      <span className="flex min-h-4 justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{left}</span>
        {right ? <span className="shrink-0">{right}</span> : null}
      </span>
    </Link>
  )
}

function Meter({ value, health }: { value: number; health: Health }) {
  return (
    <span className="mb-1 h-2 w-full overflow-hidden rounded-full bg-muted">
      <span className={cn('block h-full rounded-full', FILL[health])} style={{ width: `${Math.min(100, value)}%` }} />
    </span>
  )
}

function Pulse({ values, health }: { values: number[]; health: Health }) {
  const most = Math.max(...values, 1)
  return (
    <span className="flex h-full w-full items-end gap-0.5" aria-hidden>
      {values.map((v, i) => (
        <span
          key={i}
          className={cn('flex-1 rounded-t-[2px]', v && health !== 'bad' ? 'bg-status-good/70' : 'bg-muted-foreground/25')}
          style={{ height: v ? 5 + (v / most) * 15 : 2 }}
        />
      ))}
    </span>
  )
}

export function StatusTiles({
  status,
  health,
  phone,
  now,
}: {
  status: BoardStatus
  health: Record<keyof BoardStatus, Health>
  phone: PhoneHealth | null
  now: number
}) {
  const t = useTranslations('Dashboard.board.status')
  const format = useFormatter()
  const ago = (iso: string | null) =>
    iso ? format.relativeTime(new Date(Math.min(Date.parse(iso), now)), now) : undefined

  const { whatsapp, bot, meta, followUps } = status
  const limit = phone?.limit?.kind === 'tier' ? phone.limit.perDay : null
  const unreachable = whatsapp.connected && phone?.state === 'unavailable'
  const today = followUps.sent + followUps.left

  return (
    <section aria-label={t('label')} className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        name={t('whatsapp.name')}
        word={health.whatsapp === 'good' ? t('whatsapp.good') : unreachable ? t('whatsapp.unreachable') : t('whatsapp.bad')}
        health={health.whatsapp}
        href="/settings?tab=whatsapp"
        icon={<MessageCircle className="size-[18px]" aria-hidden />}
        meter={<Meter health={health.whatsapp} value={limit ? Math.max(2, percent(whatsapp.messagedFirst, limit)) : health.whatsapp === 'good' ? 100 : 0} />}
        left={
          health.whatsapp === 'bad'
            ? t('whatsapp.fix')
            : limit
              ? t('whatsapp.firstOf', { count: whatsapp.messagedFirst, limit: format.number(limit) })
              : t('whatsapp.first', { count: whatsapp.messagedFirst })
        }
        right={phone?.state === 'connected' && phone.quality !== 'UNKNOWN' ? t(`whatsapp.quality.${phone.quality}`) : undefined}
      />
      <Tile
        name={t('bot.name')}
        word={t(`bot.${health.bot}`)}
        health={health.bot}
        href={health.bot === 'bad' ? '/inbox?filter=help' : '/agents'}
        icon={<Bot className="size-[18px]" aria-hidden />}
        meter={<Pulse values={bot.hours} health={health.bot} />}
        left={health.bot === 'bad' ? t('bot.failed', { count: bot.failed }) : health.bot === 'off' ? t('bot.turnOn') : t('bot.period')}
        right={health.bot === 'bad' ? t('seeWhy') : ago(bot.lastAt)}
      />
      <Tile
        name={t('meta.name')}
        word={health.meta === 'good' && !meta.lastAt ? t('meta.ready') : t(`meta.${health.meta}`)}
        health={health.meta}
        href="/settings?tab=conversions"
        icon={<MetaIcon className="size-[18px]" />}
        meter={<Pulse values={meta.days} health={health.meta} />}
        left={health.meta === 'bad' ? t('meta.failed', { count: meta.failed }) : health.meta === 'off' ? t('meta.turnOn') : meta.lastAt ? t('meta.period') : t('meta.none')}
        right={health.meta === 'bad' ? t('seeWhy') : ago(meta.lastAt)}
      />
      <Tile
        name={t('followUps.name')}
        word={t(`followUps.${health.followUps}`)}
        health={health.followUps}
        href="/drip-campaigns"
        icon={<AlarmClock className="size-[18px]" aria-hidden />}
        meter={<Meter health={health.followUps} value={percent(followUps.sent, today)} />}
        left={health.followUps === 'off' ? t('followUps.turnOn') : t('followUps.sent', { sent: followUps.sent, total: today })}
        right={
          health.followUps === 'bad'
            ? health.whatsapp === 'bad' ? t('followUps.waits') : t('seeWhy')
            : health.followUps === 'good' && followUps.nextAt
              ? t('followUps.next', { when: format.dateTime(new Date(followUps.nextAt), { timeZone: browserTimeZone(), ...(Date.parse(followUps.nextAt) - now < 86_400_000 ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' }) }) })
              : undefined
        }
      />
    </section>
  )
}
