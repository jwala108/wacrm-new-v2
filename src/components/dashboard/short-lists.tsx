'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon'
import { reportRows, type AdReport } from '@/lib/ads/report'
import type { Board, Need } from '@/lib/dashboard/board'
import type { HotLead, Today } from '@/lib/dashboard/today'
import type { LeadSource } from '@/lib/contacts/lead-source'
import { cn } from '@/lib/utils'
import { useFormatDuration } from './use-format-duration'

const TOP = 3
const ROW = 'flex min-h-12 w-full items-center gap-2.5 border-b border-border text-sm'
const LINK = 'hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function List({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

const DOT: Record<Need, string> = {
  reply: 'bg-status-critical',
  help: 'bg-status-serious',
  late: 'bg-status-warning',
  failed: 'bg-muted-foreground',
}

export function NeedsList({ needs }: { needs: Board['needs'] }) {
  const t = useTranslations('Dashboard.board.needs')
  const format = useFormatter()
  const shown = (['reply', 'help', 'late', 'failed'] as const).filter((n) => n !== 'failed' || needs.failed?.count)
  return (
    <List title={t('title')} aside={<Link href="/inbox" className="text-sm font-medium text-primary hover:underline">{t('openInbox')}</Link>}>
      {shown.map((need) => {
        const count = needs[need]?.count ?? 0
        return (
          <Link key={need} href={`/inbox?filter=${need}`} className={cn(ROW, LINK)}>
            <span className={cn('size-2 shrink-0 rounded-full', DOT[need], !count && 'opacity-30')} aria-hidden />
            <span className={cn('flex-1', !count && 'text-muted-foreground')}>{t(need)}</span>
            <strong className="text-base font-semibold tabular-nums">{format.number(count)}</strong>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </Link>
        )
      })}
    </List>
  )
}

export function HotLeads({ hot, now, onAll }: { hot: Today['hot']; now: number; onAll: () => void }) {
  const t = useTranslations('Dashboard.board.hotLeads')
  return (
    <List
      title={t('title')}
      aside={hot.count > TOP ? <button type="button" onClick={onAll} className="text-sm font-medium text-primary hover:underline">{t('all')}</button> : null}
    >
      {hot.leads.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{t('none')}</p>
      ) : (
        hot.leads.slice(0, TOP).map((lead) => <HotRow key={lead.chatId} lead={lead} now={now} />)
      )}
    </List>
  )
}

export function HotRow({ lead, now }: { lead: HotLead; now: number }) {
  const t = useTranslations('Dashboard.board.hotLeads')
  const duration = useFormatDuration()
  return (
    <Link href={`/inbox?c=${lead.chatId}`} className={cn(ROW, LINK)}>
      <span className="min-w-0 flex-1 truncate">
        {lead.name || t('noName')}
        <span className="ml-2 text-[13px] text-muted-foreground">
          {t('waiting', { time: duration(Math.max(1, Math.round((now - Date.parse(lead.since)) / 60_000))) })}
        </span>
      </span>
      <span className="rounded-md bg-status-serious/15 px-2 py-0.5 text-[13px] font-semibold text-[#9a3412] tabular-nums dark:text-status-serious">{lead.score}</span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  )
}

/** Sources and single ads in one list, the ones with the most leads first. */
export function PlacesList({ results, report }: { results: Board['sourceResults']; report: AdReport | null }) {
  const t = useTranslations('Dashboard.board.places')
  const tSource = useTranslations('Contacts.sources')
  const format = useFormatter()
  const ads = report ? reportRows(report.ads, 'ads').filter((a) => a.leads > 0) : []
  const rows: { key: string; source: LeadSource; name: string; kind: string | null; leads: number; won: number }[] = [
    ...results
      .map((r) => ({ key: r.source, source: r.source, name: tSource(r.source), kind: null, leads: r.won + r.talking + r.lost, won: r.won }))
      // Meta leads whose ad is not known stay in a row of their own.
      .map((r) => r.source !== 'meta' ? r : ads.reduce((left, ad) => ({ ...left, leads: left.leads - ad.leads, won: Math.max(0, left.won - ad.won) }), r))
      .filter((r) => r.leads > 0),
    ...ads.map((a) => ({ key: a.key, source: 'meta' as const, name: a.name ?? t('unknownAd'), kind: t('metaAd'), leads: a.leads, won: a.won })),
  ].sort((a, b) => b.leads - a.leads)
  const rest = rows.slice(TOP)

  return (
    <section aria-label={t('title')}>
      <table className="w-full table-fixed text-sm">
        <colgroup><col /><col className="w-14" /><col className="w-20" /></colgroup>
        <thead>
          <tr className="border-b border-border text-[13px] text-muted-foreground *:pb-2.5">
            <th className="text-left text-[15px] font-semibold text-foreground">{t('title')}</th>
            <th className="text-right font-normal">{t('leads')}</th>
            <th className="text-right font-normal">{t('customers')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, TOP).map((r) => (
            <tr key={r.key} className="h-12 border-b border-border">
              <td className="pr-2">
                <span className="flex min-w-0 items-center gap-2.5">
                  <LeadSourceIcon source={r.source} />
                  <span className="truncate" title={r.name}>{r.name}{r.kind ? <span className="text-[13px] text-muted-foreground"> {r.kind}</span> : null}</span>
                </span>
              </td>
              <td className="text-right tabular-nums">{format.number(r.leads)}</td>
              <td className="text-right font-semibold tabular-nums">{format.number(r.won)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="flex justify-between gap-3 pt-2.5 text-sm text-muted-foreground">
        <span>
          {rows.length === 0 ? t('none') : rest.length ? t('rest', { count: rest.reduce((n, r) => n + r.leads, 0), places: rest.length }) : ''}
        </span>
        <Link href="/ads/reports" className="font-medium text-primary hover:underline">{t('adReport')}</Link>
      </p>
    </section>
  )
}
