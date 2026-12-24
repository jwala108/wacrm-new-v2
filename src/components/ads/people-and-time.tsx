'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import { Skeleton } from '@/components/dashboard/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PEOPLE_BY, type PeopleBy, type PeopleRow } from '@/lib/ads/meta-ads'
import { browserTimeZone, percent } from '@/lib/dashboard/board'
import type { Days } from '@/lib/dashboard/period'
import { APP_FORMAT_LOCALE } from '@/lib/i18n/format-locale'
import { cn } from '@/lib/utils'

/** Null while it loads, `failed` when Meta does not tell. */
export function useAdPeople(by: PeopleBy, { from, to }: Days, ad?: string): PeopleRow[] | 'failed' | null {
  const query = new URLSearchParams({ by, from, to, tz: browserTimeZone(), ...(ad ? { ad } : {}) }).toString()
  const [loaded, setLoaded] = useState<{ query: string; rows: PeopleRow[] | 'failed' } | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/ads/people?${query}`, { signal: abort.signal })
      .then(async (res) => {
        const body = await res.json()
        if (!res.ok || body.state !== 'ok') throw new Error(body.state ?? body.error)
        setLoaded({ query, rows: body.rows })
      })
      .catch(() => !abort.signal.aborted && setLoaded({ query, rows: 'failed' }))
    return () => abort.abort()
  }, [query])
  return loaded?.query === query ? loaded.rows : null
}

const byKey = (a: PeopleRow, b: PeopleRow) => a.key.localeCompare(b.key, 'en', { numeric: true })
const hour = (h: number) =>
  new Intl.DateTimeFormat(APP_FORMAT_LOCALE, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 1, h)))

export function PeopleAndTime({ days, money }: { days: Days; money: (value: number) => string }) {
  const t = useTranslations('Dashboard.ads')
  const [by, setBy] = useState<PeopleBy>('age')
  const found = useAdPeople(by, days)
  const rows = Array.isArray(found)
    ? [...found].sort(by === 'age' || by === 'time' ? byKey : (a, b) => b.spend - a.spend)
    : []
  const most = Math.max(...rows.map((r) => r.chats), 1)
  const priced = rows.filter((r) => r.chats > 0)
  const cheapest = priced.length > 1 ? priced.reduce((a, b) => (b.spend / b.chats < a.spend / a.chats ? b : a)) : null
  const name = ({ key }: PeopleRow) =>
    by === 'time' ? `${hour(Number(key))} – ${hour(Number(key) + 3)}`
    : by === 'age' && /^\d/.test(key) ? key.replace('-', '–')
    : t.has(`people.${key}`) ? t(`people.${key}`)
    : key

  return (
    <>
      <Tabs value={by} onValueChange={(v) => setBy(v as PeopleBy)}>
        <TabsList aria-label={t('view.people')} variant="line">
          {PEOPLE_BY.map((b) => <TabsTrigger key={b} value={b} className="px-3 text-[13px]">{t(`peopleBy.${b}`)}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {found === null ? (
        <Skeleton className="h-64 w-full" />
      ) : rows.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground">{t(found === 'failed' ? 'peopleFailed' : 'empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse" data-testid="ad-people">
            <thead>
              <tr className="text-xs text-muted-foreground *:pb-2 *:font-normal *:nth-[n+3]:text-right">
                <th className="text-left">{t(`peopleBy.${by}`)}</th>
                <th className="w-[36%] text-left">{t('number.chats')}</th>
                <th>{t('number.costPerChat')}</th>
                <th>{t('number.clicks')}</th>
                <th>{t('number.ctr')}</th>
                <th>{t('spentShort')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="h-12 border-t border-border/70 tabular-nums *:nth-[n+3]:text-right">
                  <th scope="row" className="pr-3 text-left font-medium whitespace-nowrap">{name(r)}</th>
                  <td>
                    <span className="flex items-center gap-3">
                      <Bar share={percent(r.chats, most)} />
                      <span className="w-9 text-right">{r.chats}</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {r === cheapest ? <span className="mr-2 text-xs text-[#137333] dark:text-status-good">{t('cheapest')}</span> : null}
                    <strong className="font-semibold">{r.chats ? money(r.spend / r.chats) : '–'}</strong>
                  </td>
                  <td>{r.clicks}</td>
                  <td>{r.impressions ? `${((r.clicks * 100) / r.impressions).toFixed(1)}%` : '–'}</td>
                  <td>{money(r.spend)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('peopleNote')}</p>
    </>
  )
}

export function Bar({ share, className }: { share: number; className?: string }) {
  return (
    <span className={cn('h-2 flex-1 overflow-hidden rounded-full bg-muted', className)} aria-hidden>
      <span className="block h-full rounded-full bg-[#1c5fbe]" style={{ width: `${share}%` }} />
    </span>
  )
}
