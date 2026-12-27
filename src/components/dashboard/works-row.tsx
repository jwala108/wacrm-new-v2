'use client'

import Link from 'next/link'
import { CircleAlert, CircleCheck, CircleMinus, MessageCircle } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { browserTimeZone, type Board, type Health } from '@/lib/dashboard/board'
import { botShare, FEATURES, type Feature, type Today } from '@/lib/dashboard/today'
import { useView } from '@/hooks/use-view'
import type { Feature as Switchable } from '@/lib/features/registry'
import { cn } from '@/lib/utils'
import type { PhoneHealth } from '@/lib/whatsapp/phone-health'

const MARK = { good: CircleCheck, bad: CircleAlert, off: CircleMinus }
export const HEALTH_TEXT: Record<Health, string> = {
  good: 'text-[#0b6f0b] dark:text-status-good',
  bad: 'text-[#b42828] dark:text-status-critical',
  off: 'text-muted-foreground',
}

export const FEATURE_HREF: Record<Feature | 'whatsapp', string> = {
  whatsapp: '/settings?tab=whatsapp',
  bot: '/agents',
  meta: '/settings?tab=ad-events',
  followUps: '/drip-campaigns',
  broadcasts: '/broadcasts',
  adReport: '/ads/reports',
  templates: '/broadcasts/templates',
  score: '/agents',
  pages: '/settings?tab=meta-pages',
  phones: '/settings?tab=account&view=notifications',
}

/** What the agency can switch off, behind each tick. */
const NEEDS: Partial<Record<Feature | 'whatsapp', Switchable[]>> = {
  bot: ['ai_replies'],
  meta: ['capi'],
  followUps: ['drip', 'date_messages'],
  broadcasts: ['broadcasts'],
  adReport: ['ad_reports'],
  score: ['lead_score'],
  pages: ['lead_forms', 'messenger', 'instagram', 'comments'],
}

/** Whether this person has the feature behind a tick or a warning. */
export function useHas(): (feature: Feature | 'whatsapp') => boolean {
  const { features } = useView()
  return (feature) => NEEDS[feature]?.some((f) => features.has(f)) ?? true
}

/** The number, and a tick for every feature that works. */
export function WorksRow({
  board,
  today,
  health,
  phone,
  asking,
  now,
}: {
  board: Board
  today: Today
  health: Record<Feature | 'whatsapp', Health>
  phone: PhoneHealth | null
  /** Meta has not answered about the ads yet. */
  asking: boolean
  now: number
}) {
  const t = useTranslations('Dashboard.board.works')
  const has = useHas()
  const format = useFormatter()
  const ago = (iso: string) => format.relativeTime(new Date(Math.min(Date.parse(iso), now)), now)
  const { bot, meta, followUps, whatsapp } = board.status
  const { broadcasts, templates, score, phones } = today.works
  const share = botShare(board.replies)
  const limit = phone?.limit?.kind === 'tier' ? phone.limit.perDay : null

  const note: Record<Feature, string> = {
    bot:
      health.bot === 'bad' ? t('bot.failed', { count: bot.failed })
      : health.bot === 'off' ? t('off')
      : share === null ? t('bot.on') : t('bot.share', { percent: share }),
    meta:
      health.meta === 'bad' ? t('meta.failed', { count: meta.failed })
      : health.meta === 'off' ? t('off')
      : meta.lastAt ? t('meta.sent', { ago: ago(meta.lastAt) }) : t('meta.ready'),
    followUps:
      health.followUps === 'bad' ? (health.whatsapp === 'bad' ? t('followUps.waits') : t('followUps.stopped'))
      : health.followUps === 'off' ? t('off')
      : followUps.nextAt
        ? t('followUps.next', {
            when: format.dateTime(new Date(followUps.nextAt), {
              timeZone: browserTimeZone(),
              ...(Date.parse(followUps.nextAt) - now < 86_400_000 ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' }),
            }),
          })
        : t('followUps.on'),
    broadcasts: !broadcasts ? t('broadcasts.none')
      : health.broadcasts === 'bad' ? t('broadcasts.failed')
      : t(`broadcasts.${broadcasts.status as 'scheduled' | 'sending' | 'sent'}`),
    adReport: health.adReport === 'bad' ? t('adReport.bad')
      : health.adReport === 'good' ? t('adReport.good')
      : asking ? t('adReport.asking') : t('adReport.none'),
    templates: templates.approved ? t('templates.approved', { count: templates.approved })
      : templates.stopped ? t('templates.stopped') : t('templates.none'),
    score: health.score === 'bad' ? t('score.behind')
      : health.score === 'off' ? t('off')
      : score.lastAt ? t('score.updated', { ago: ago(score.lastAt) }) : t('score.on'),
    pages: health.pages === 'bad' ? t('pages.bad')
      : health.pages === 'off' ? t('off') : today.pages.map((p) => p.name).join(', '),
    phones: phones ? t('phones.on', { count: phones }) : t('phones.none'),
  }

  const WhatsAppMark = MARK[health.whatsapp]
  return (
    <section aria-label={t('label')} className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(230px,1fr)_3fr]">
      <Link
        href={FEATURE_HREF.whatsapp}
        data-health={health.whatsapp}
        className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <MessageCircle className="size-4 text-[#128c4b] dark:text-[#25d366]" aria-hidden />
          {t('number')}
        </span>
        <strong className="mt-0.5 block text-[22px] leading-8 font-semibold tracking-tight tabular-nums">
          {phone?.displayPhoneNumber ?? (health.whatsapp === 'good' ? '…' : t('noNumber'))}
        </strong>
        <span className={cn('flex items-center gap-1.5 text-sm font-medium', HEALTH_TEXT[health.whatsapp])}>
          <WhatsAppMark className="size-4" aria-hidden />
          {health.whatsapp === 'good' ? t('connected') : phone?.state === 'stopped' ? t('stopped') : phone?.state === 'unavailable' ? t('unreachable') : t('notConnected')}
        </span>
        {health.whatsapp === 'good' ? (
          <span className="mt-0.5 block text-[13px] text-muted-foreground">
            {[
              phone && phone.quality !== 'UNKNOWN' ? t(`quality.${phone.quality}`) : null,
              limit ? t('used', { count: whatsapp.messagedFirst, limit: format.number(limit) }) : null,
            ].filter(Boolean).join(', ')}
          </span>
        ) : null}
      </Link>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
        {FEATURES.filter(has).map((feature) => {
          const Mark = MARK[health[feature]]
          return (
            <li key={feature}>
              <Link
                href={feature === 'bot' && health.bot === 'bad' ? '/inbox?filter=help' : FEATURE_HREF[feature]}
                data-feature={feature}
                data-health={health[feature]}
                className="flex gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Mark className={cn('mt-0.5 size-[18px] shrink-0', HEALTH_TEXT[health[feature]])} aria-hidden />
                <span className="min-w-0 leading-snug">
                  <span className={cn('block text-sm font-medium', health[feature] === 'bad' && HEALTH_TEXT.bad)}>{t(`${feature}.name`)}</span>
                  <span className={cn('block text-[13px]', health[feature] === 'bad' ? HEALTH_TEXT.bad : 'text-muted-foreground')}>{note[feature]}</span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
