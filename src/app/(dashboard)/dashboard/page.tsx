'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'

import { useShows } from '@/hooks/use-view';
import { AdsCard } from '@/components/dashboard/ads-card'
import { PeopleSheet, type PeopleOf } from '@/components/dashboard/people-sheet'
import { PeriodPicker, usePeriod } from '@/components/dashboard/period-picker'
import { SetupChecklist } from '@/components/dashboard/setup-checklist'
import { Skeleton } from '@/components/dashboard/skeleton'
import { ScoreCard } from '@/components/dashboard/score-card'
import { SourcesCard } from '@/components/dashboard/sources-card'
import { StoreList } from '@/components/store/store-list'
import { HotLeads, NeedsList, PlacesList } from '@/components/dashboard/short-lists'
import { StageRow } from '@/components/dashboard/stage-row'
import { TodayList } from '@/components/dashboard/today-list'
import { EventsCard, NewLeadsCard, PlanCard, RepliesCard } from '@/components/dashboard/trend-cards'
import { IN_BOXES, WaitingBoxes } from '@/components/dashboard/waiting-boxes'
import { WorksRow } from '@/components/dashboard/works-row'
import { SetupSkipButton } from '@/components/setup-skip-button'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { usePhone } from '@/hooks/use-media-query'
import { useAdReport } from '@/hooks/use-ad-report'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { useSetupSkip } from '@/hooks/use-setup-skip'
import { formatCurrency } from '@/lib/currency'
import { browserTimeZone, loadBoard, type Board } from '@/lib/dashboard/board'
import { featureHealth, loadToday, todayItems, type Today } from '@/lib/dashboard/today'
import { createClient } from '@/lib/supabase/client'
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
  const phone = usePhone()
  const period = usePeriod()
  const { from, to } = period
  const { defaultCurrency } = useAuth()
  const { skipped } = useSetupSkip('dashboard')
  const shows = useShows()
  const boxes = (['dash.leads', 'dash.replies', 'dash.events', 'dash.sources', 'dash.score', 'dash.plan', 'dash.ads'] as const).some(shows)

  const [loaded, setLoaded] = useState<{ board: Board; today: Today } | null>(null)
  const [failed, setFailed] = useState(false)
  const [number, setNumber] = useState<PhoneHealth | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [people, setPeople] = useState<PeopleOf | null>(null)
  const [details, setDetails] = useState(false)
  const ads = useAdReport(period)
  const latest = useRef(0)
  const debounce = useRef<number | null>(null)

  const refresh = useCallback((from: string, to: string) => {
    const mine = ++latest.current
    const db = createClient()
    Promise.all([loadBoard(db, { from, to }, browserTimeZone()), loadToday(db, { from, to }, browserTimeZone())])
      .then(([board, today]) => {
        if (mine !== latest.current) return
        setLoaded({ board, today })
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
        if (health) setNumber(health)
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

  const current = loaded?.board.from === from && loaded.board.to === to ? loaded : null
  const board = current?.board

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
  if (board && !board.setup.hasConversations && !skipped) return <SetupChecklist setup={board.setup} />

  if (!current || !board) {
    return (
      <div className="mx-auto max-w-[1160px] space-y-10" aria-hidden>
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-28" />
        <Skeleton className="h-56" />
        <Skeleton className="h-60" />
      </div>
    )
  }

  const { today } = current
  const health = featureHealth(board, today, number?.state, ads.report)
  const todo = todayItems(board, today, health, ads.report).filter((item) => !phone || !IN_BOXES.includes(item.kind))
  const spent = ads.report?.currency ?? defaultCurrency

  return (
    <div className="mx-auto max-w-[1160px] space-y-10 pb-6 max-lg:flex max-lg:flex-col max-lg:gap-7 max-lg:space-y-0">
      <WaitingBoxes today={today} onHot={() => setPeople({ kind: 'hot' })} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        {board.setup.hasConversations ? null : <SetupSkipButton page="dashboard" className="mr-auto px-0" />}
        {failed ? <p role="alert" className="mr-auto text-sm text-status-critical">{t('loadFailed')}</p> : null}
        <PeriodPicker />
      </div>
      {shows('dash.works') && <div className="max-lg:order-last"><WorksRow board={board} today={today} health={health} phone={number} asking={!ads.report && !ads.failed} now={now} /></div>}
      {(!phone || todo.length > 0) && <TodayList
        items={todo}
        board={board}
        today={today}
        now={now}
        money={(value) => formatCurrency(value, spent)}
        onHot={() => setPeople({ kind: 'hot' })}
      />}
      {shows('dash.stages') && <StageRow
        funnel={board.funnel}
        today={today}
        currency={defaultCurrency}
        onStage={(step, name) => setPeople({ kind: 'stage', step, name })}
        onGoal={() => refresh(from, to)}
      />}
      <div className="grid gap-x-12 gap-y-10 md:grid-cols-2 xl:grid-cols-3">
        {shows('dash.needs') && <NeedsList needs={board.needs} />}
        {shows('dash.hot') && <HotLeads hot={today.hot} now={now} onAll={() => setPeople({ kind: 'hot' })} />}
        {shows('dash.store') && <StoreList />}
        {shows('dash.places') && <PlacesList results={board.sourceResults} report={ads.report} />}
      </div>
      {boxes && <Button variant="secondary" aria-expanded={details} onClick={() => setDetails(!details)}>
        {t(details ? 'hideDetails' : 'details')}
      </Button>}
      {details && boxes ? (
        <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
          {shows('dash.leads') && <NewLeadsCard board={board} now={now} />}
          {shows('dash.replies') && <RepliesCard board={board} />}
          {shows('dash.events') && <EventsCard events={board.events} />}
          {shows('dash.sources') && <SourcesCard results={board.sourceResults} />}
          {shows('dash.score') && <ScoreCard results={board.scoreResults} />}
          {shows('dash.plan') && <PlanCard plan={board.plan} />}
          {shows('dash.ads') && <AdsCard period={period} report={ads.report} failed={ads.failed} />}
        </div>
      ) : null}
      <PeopleSheet of={people} days={period} hot={today.hot} currency={defaultCurrency} now={now} onClose={() => setPeople(null)} />
    </div>
  )
}
