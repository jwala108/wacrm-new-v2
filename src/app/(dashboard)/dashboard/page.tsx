'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'

import { AdsCard } from '@/components/dashboard/ads-card'
import { FunnelCard } from '@/components/dashboard/funnel-card'
import { NeedsCard } from '@/components/dashboard/needs-card'
import { PeriodPicker, usePeriod } from '@/components/dashboard/period-picker'
import { SetupChecklist } from '@/components/dashboard/setup-checklist'
import { Skeleton } from '@/components/dashboard/skeleton'
import { ScoreCard } from '@/components/dashboard/score-card'
import { SourcesCard } from '@/components/dashboard/sources-card'
import { StatusTiles } from '@/components/dashboard/status-tiles'
import { EventsCard, NewLeadsCard, PlanCard, RepliesCard } from '@/components/dashboard/trend-cards'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { boardHealth, browserTimeZone, loadBoard, type Board } from '@/lib/dashboard/board'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { PhoneHealth } from '@/lib/whatsapp/phone-health'

const POLL_MS = 60_000
const REALTIME_DEBOUNCE_MS = 2_000

export default function DashboardPage() {
  return (
    <Suspense fallback={null}>
      <TooltipProvider>
        <Dashboard />
      </TooltipProvider>
    </Suspense>
  )
}

function Dashboard() {
  const t = useTranslations('Dashboard.board')
  const period = usePeriod()
  const { from, to } = period
  const { defaultCurrency } = useAuth()

  const [loaded, setLoaded] = useState<Board | null>(null)
  const [failed, setFailed] = useState(false)
  const [phone, setPhone] = useState<PhoneHealth | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const latest = useRef(0)
  const debounce = useRef<number | null>(null)

  const refresh = useCallback((from: string, to: string) => {
    const mine = ++latest.current
    loadBoard(createClient(), { from, to }, browserTimeZone())
      .then((board) => {
        if (mine !== latest.current) return
        setLoaded(board)
        setFailed(false)
        setNow(Date.now())
      })
      .catch((err) => {
        if (mine !== latest.current) return
        console.error('[dashboard] load failed:', err)
        setFailed(true)
      })
    // Meta can drop the number while the page is open. The browser keeps the answer for 5 minutes.
    fetch('/api/whatsapp/health')
      .then((res) => (res.ok ? (res.json() as Promise<PhoneHealth>) : null))
      .then((health) => {
        if (health) setPhone(health)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    refresh(from, to)
    const tick = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh(from, to)
    }, POLL_MS)
    return () => window.clearInterval(tick)
  }, [from, to, refresh])

  useEffect(
    () => () => {
      if (debounce.current) window.clearTimeout(debounce.current)
    },
    [],
  )

  const soon = useCallback(() => {
    if (debounce.current) window.clearTimeout(debounce.current)
    debounce.current = window.setTimeout(() => refresh(from, to), REALTIME_DEBOUNCE_MS)
  }, [from, to, refresh])
  useRealtime({ channelName: 'dashboard-board', onMessageEvent: soon, onConversationEvent: soon })

  const board = loaded?.from === from && loaded.to === to ? loaded : null

  if (failed && !board) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => refresh(from, to)}>
          {t('retry')}
        </Button>
      </div>
    )
  }
  if (board && !board.setup.hasConversations) return <SetupChecklist setup={board.setup} />

  const health = board ? boardHealth(board.status, phone?.state) : null
  const problems = health ? Object.values(health).filter((h) => h === 'bad').length : 0

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {health ? (
          <p
            role="status"
            className={cn(
              'inline-flex items-center gap-2 rounded-full px-3 py-1 text-[13px] font-medium',
              failed || problems
                ? 'bg-status-critical/12 text-[#b42828] dark:text-status-critical'
                : 'bg-status-good/12 text-[#0b6f0b] dark:text-status-good',
            )}
          >
            <span className="size-2 rounded-full bg-current" aria-hidden />
            {failed ? t('loadFailed') : problems ? t('problems', { count: problems }) : t('allGood')}
          </p>
        ) : (
          <Skeleton className="h-7 w-44 rounded-full" />
        )}
        <PeriodPicker />
      </div>
      {board && health ? (
        <>
          <StatusTiles status={board.status} health={health} phone={phone} now={now} />
          <div className="grid gap-3.5 lg:grid-cols-3">
            <FunnelCard funnel={board.funnel} currency={defaultCurrency} />
            <NeedsCard needs={board.needs} />
          </div>
          <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
            <NewLeadsCard board={board} now={now} />
            <RepliesCard board={board} />
            <EventsCard events={board.events} />
          </div>
          <div className="grid gap-3.5 lg:grid-cols-3">
            <SourcesCard results={board.sourceResults} />
            <ScoreCard results={board.scoreResults} />
            <PlanCard plan={board.plan} />
          </div>
          <AdsCard period={period} />
        </>
      ) : (
        <div className="grid gap-3.5 lg:grid-cols-3" aria-hidden>
          <Skeleton className="h-28 rounded-xl lg:col-span-3" />
          <Skeleton className="h-72 rounded-xl lg:col-span-2" />
          <Skeleton className="h-72 rounded-xl" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      )}
    </div>
  )
}
