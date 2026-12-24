'use client'

import { useCallback } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BOARD_RANGES, parseRange } from '@/lib/dashboard/board'

/** The period lives in the address, so a reload or a link keeps it. */
export function useRange() {
  const searchParams = useSearchParams()
  return parseRange(searchParams.get('range'))
}

export function RangeTabs() {
  const t = useTranslations('Dashboard.board.range')
  const router = useRouter()
  const pathname = usePathname()
  const range = useRange()
  const change = useCallback(
    (value: string) => router.replace(`${pathname}?range=${value}`, { scroll: false }),
    [router, pathname],
  )
  return (
    <Tabs value={String(range)} onValueChange={change}>
      <TabsList aria-label={t('label')}>
        {BOARD_RANGES.map((r) => (
          <TabsTrigger key={r} value={String(r)} className="px-2.5 text-xs">
            {t(`${r}`)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
