'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatCurrency } from '@/lib/currency'
import { browserTimeZone } from '@/lib/dashboard/board'
import type { Days } from '@/lib/dashboard/period'
import type { Today } from '@/lib/dashboard/today'
import { createClient } from '@/lib/supabase/client'
import { HotRow } from './short-lists'
import { Skeleton } from './skeleton'

export type PeopleOf = { kind: 'hot' } | { kind: 'stage'; step: number; name: string }

interface Lead {
  contact_id: string
  chat_id: string | null
  name: string | null
  phone: string
  stage: string | null
  lead_at: string
  value: number | null
  score: number | null
}

/** The people behind a number of the dashboard. */
export function PeopleSheet({ of, days, hot, currency, now, onClose }: {
  of: PeopleOf | null
  days: Days
  hot: Today['hot']
  currency: string
  now: number
  onClose: () => void
}) {
  const t = useTranslations('Dashboard.board.people')
  return (
    <Sheet open={of !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto">
        <SheetHeader className="border-b border-border">
          <SheetTitle>{of?.kind === 'stage' ? of.name : t('hot')}</SheetTitle>
          <SheetDescription>{of?.kind === 'stage' ? t('stageNote') : t('hotNote', { count: hot.count })}</SheetDescription>
        </SheetHeader>
        <div className="px-4">
          {of?.kind === 'hot' ? hot.leads.map((lead) => <HotRow key={lead.chatId} lead={lead} now={now} />) : null}
          {of?.kind === 'stage' ? <StageLeads key={of.step} step={of.step} days={days} currency={currency} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function StageLeads({ step, days: { from, to }, currency }: { step: number; days: Days; currency: string }) {
  const t = useTranslations('Dashboard.board.people')
  const format = useFormatter()
  const [leads, setLeads] = useState<Lead[] | 'failed' | null>(null)

  useEffect(() => {
    let gone = false
    void createClient()
      .rpc('dashboard_leads', { p_from: from, p_to: to, p_step: step, p_tz: browserTimeZone() })
      .then(({ data, error }) => {
        if (!gone) setLeads(error ? 'failed' : (data as Lead[]))
      })
    return () => {
      gone = true
    }
  }, [from, to, step])

  if (leads === null) return <Skeleton className="my-4 h-40" />
  if (leads === 'failed' || leads.length === 0) {
    return <p className="py-6 text-sm text-muted-foreground">{t(leads === 'failed' ? 'failed' : 'none')}</p>
  }
  return leads.map((lead) => {
    const day = format.dateTime(new Date(lead.lead_at), { day: 'numeric', month: 'short', timeZone: browserTimeZone() })
    const body = (
      <>
        <span className="min-w-0 flex-1 py-2">
          <span className="block truncate font-medium">{lead.name || lead.phone}</span>
          <span className="block truncate text-[13px] text-muted-foreground">{[lead.stage, day].filter(Boolean).join(', ')}</span>
        </span>
        <span className="text-sm font-semibold tabular-nums">{lead.value ? formatCurrency(lead.value, currency) : lead.score}</span>
      </>
    )
    const look = 'flex min-h-12 items-center gap-2.5 border-b border-border text-sm'
    return lead.chat_id ? (
      <Link key={lead.contact_id} href={`/inbox?c=${lead.chat_id}`} className={`${look} hover:bg-muted/50`}>{body}</Link>
    ) : (
      <div key={lead.contact_id} className={look}>{body}</div>
    )
  })
}
