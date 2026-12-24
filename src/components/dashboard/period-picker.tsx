'use client'

import { useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CalendarDays, ChevronDown } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { MonthGrid } from '@/components/drip/day-calendar'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { browserTimeZone } from '@/lib/dashboard/board'
import { addDays, OLDEST_DAYS, parsePeriod, periodParam, PRESETS, type Period } from '@/lib/dashboard/period'
import { dayInZone, utcDay } from '@/lib/days'
import { cn } from '@/lib/utils'

const todayHere = () => dayInZone(new Date(), browserTimeZone())

/** The period lives in the address, so a reload or a link keeps it. */
export function usePeriod(): Period {
  return parsePeriod(useSearchParams().get('range'), todayHere())
}

export function PeriodPicker() {
  const t = useTranslations('Dashboard.board.range')
  const router = useRouter()
  const pathname = usePathname()
  const period = usePeriod()
  const dates = useDates()
  const [open, setOpen] = useState(false)

  function choose(param: string) {
    router.replace(`${pathname}?range=${param}`, { scroll: false })
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" aria-label={`${t('label')}: ${dates(period.from, period.to)}`} />}>
        <CalendarDays aria-hidden />
        <span>{t(period.preset ?? 'custom')}</span>
        <span className="font-normal text-muted-foreground">{dates(period.from, period.to)}</span>
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t('label')} className="w-auto max-w-[calc(100vw-1rem)] gap-0 p-0 sm:flex-row">
        <div className="grid grid-cols-2 content-start gap-0.5 border-b border-border p-2 sm:w-40 sm:grid-cols-1 sm:border-r sm:border-b-0">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={preset === period.preset}
              onClick={() => choose(preset)}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                preset === period.preset && 'bg-primary/12 font-medium text-primary hover:bg-primary/12',
              )}
            >
              {t(preset)}
            </button>
          ))}
        </div>
        <RangeCalendar period={period} onApply={(from, to) => choose(periodParam({ preset: null, from, to }))} />
      </PopoverContent>
    </Popover>
  )
}

function useDates() {
  const format = useFormatter()
  return (from: string, to: string) =>
    format.dateTimeRange(utcDay(from), utcDay(to), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function RangeCalendar({ period, onApply }: { period: Period; onApply: (from: string, to: string) => void }) {
  const t = useTranslations('Dashboard.board.range')
  const dates = useDates()
  const today = todayHere()
  const oldest = addDays(today, -OLDEST_DAYS)
  const [from, setFrom] = useState(period.from)
  // Null after the first click. Applied like that, it is one day.
  const [to, setTo] = useState<string | null>(period.to)

  function pick(day: string) {
    if (to !== null) {
      setFrom(day)
      setTo(null)
    } else if (day < from) {
      setFrom(day)
      setTo(from)
    } else {
      setTo(day)
    }
  }

  return (
    <div className="p-3 sm:w-76">
      <MonthGrid
        start={period.to}
        first={oldest}
        last={today}
        isOff={(day) => day > today || day < oldest}
        lookOf={(day) => (day === from || day === to ? 'picked' : to !== null && day > from && day < to ? 'between' : null)}
        onPick={pick}
      />
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {dates(from, to ?? from)}
        </p>
        <Button size="sm" onClick={() => onApply(from, to ?? from)}>{t('apply')}</Button>
      </div>
    </div>
  )
}
