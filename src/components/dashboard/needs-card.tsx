'use client'

import Link from 'next/link'
import { ChevronRight, CircleCheck } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { NEEDS, type Board, type Need } from '@/lib/dashboard/board'
import { cn } from '@/lib/utils'
import { Panel } from './chart-parts'
import { initialsOf } from './initials'

const DOT: Record<Need, string> = {
  reply: 'bg-status-critical',
  help: 'bg-status-serious',
  late: 'bg-status-warning',
  failed: 'bg-muted-foreground',
}

export function NeedsCard({ needs }: { needs: Board['needs'] }) {
  const t = useTranslations('Dashboard.board.needs')
  const format = useFormatter()
  const people = NEEDS.reduce((n, need) => n + (needs[need]?.count ?? 0), 0)

  return (
    <Panel
      title={t('title')}
      aside={
        <Link href="/inbox" className="text-sm font-medium text-primary hover:underline">
          {t('openInbox')}
        </Link>
      }
    >
      <p className="flex items-center gap-2">
        <span className="text-5xl leading-none font-semibold tracking-tight tabular-nums">{format.number(people)}</span>
        <span className="text-muted-foreground">{t('people', { count: people })}</span>
        {people === 0 ? <CircleCheck className="size-5 text-status-good" aria-hidden /> : null}
      </p>
      <ul className="mt-auto divide-y divide-border">
        {NEEDS.map((need) => {
          const { count, names } = needs[need] ?? { count: 0, names: [] }
          return (
            <li key={need}>
              <Link
                href={`/inbox?filter=${need}`}
                className="-mx-1 flex min-h-11 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className={cn('size-2.5 shrink-0 rounded-full', DOT[need], !count && 'opacity-30')} aria-hidden />
                <span className={cn('min-w-0 flex-1 truncate font-medium', !count && 'text-muted-foreground')}>{t(need)}</span>
                <span className="flex pl-1.5" aria-hidden>
                  {names.map((name, i) => (
                    <span
                      key={i}
                      title={name}
                      className="-ml-1.5 grid size-6.5 place-items-center rounded-full border-2 border-card bg-primary-soft text-[10px] font-semibold text-primary"
                    >
                      {initialsOf(name)}
                    </span>
                  ))}
                </span>
                <strong className="min-w-5 text-right text-base font-semibold tabular-nums">{format.number(count)}</strong>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}
