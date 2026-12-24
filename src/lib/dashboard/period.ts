import { isoDay, utcDay } from '@/lib/days'

export const PRESETS = [
  'today', 'yesterday', 'last7', 'last14', 'last30', 'last90', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth',
] as const
export type Preset = (typeof PRESETS)[number]

/** First and last day, both counted. */
export interface Days {
  from: string
  to: string
}

export interface Period extends Days {
  /** Null: picked on the calendar. */
  preset: Preset | null
}

/** Meta keeps spend for about three years. The database checks it too. */
export const OLDEST_DAYS = 1095

export function addDays(day: string, by: number): string {
  const d = utcDay(day)
  return isoDay(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + by)
}

/** Weeks start on Monday, and "last 7 days" ends today. */
export function presetDays(preset: Preset, today: string): Days {
  const [year, month] = today.split('-').map(Number)
  const monday = addDays(today, -((utcDay(today).getUTCDay() + 6) % 7))
  switch (preset) {
    case 'today': return { from: today, to: today }
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) }
    case 'last7': return { from: addDays(today, -6), to: today }
    case 'last14': return { from: addDays(today, -13), to: today }
    case 'last30': return { from: addDays(today, -29), to: today }
    case 'last90': return { from: addDays(today, -89), to: today }
    case 'thisWeek': return { from: monday, to: today }
    case 'lastWeek': return { from: addDays(monday, -7), to: addDays(monday, -1) }
    case 'thisMonth': return { from: isoDay(year, month - 1, 1), to: today }
    case 'lastMonth': return { from: isoDay(year, month - 2, 1), to: isoDay(year, month - 1, 0) }
  }
}

function isDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(utcDay(day).getTime()) && addDays(day, 0) === day
}

/** Reads `?range=lastWeek` or `?range=2026-12-05_2026-12-12`; anything else is the last 7 days. */
export function parsePeriod(raw: string | null, today: string): Period {
  const [from, to = ''] = (raw ?? '').split('_')
  if (isDay(from) && isDay(to) && from <= to && to <= today && from >= addDays(today, -OLDEST_DAYS)) {
    return { preset: null, from, to }
  }
  const preset = PRESETS.find((p) => p === raw) ?? 'last7'
  return { preset, ...presetDays(preset, today) }
}

export const periodParam = (period: Period) => period.preset ?? `${period.from}_${period.to}`
