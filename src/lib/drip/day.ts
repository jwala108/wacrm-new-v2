import { fromWallClock, wallClock } from '@/lib/automations/schedule'

/** What the AI found in a customer's message about when to write again. */
export interface NamedDay {
  kind: 'in' | 'weekday' | 'date'
  /** 'in': how many of `unit` from now. */
  amount?: number
  unit?: 'hour' | 'day' | 'week' | 'month'
  /** 'weekday': 0 = Sunday. */
  weekday?: number
  /** 'date': day of the month, with the month and year when given. */
  day?: number
  month?: number
  year?: number
  /** "17:30", when the customer named a time. */
  time?: string
}

export interface WorkingHours {
  timezone: string
  send_days: number[]
}

const DAY_MS = 86_400_000
const MAX_DAYS_AHEAD = 730

const isInt = (n: unknown, min: number, max: number): n is number =>
  Number.isInteger(n) && (n as number) >= min && (n as number) <= max

/** `day` of a month, or its last day when the month is shorter. */
function monthDay(year: number, month: number, day: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(day, last))
}

/**
 * The moment a named day stands for, or null when it makes no sense. Days
 * are counted in the business's time zone. "Next month" is the same date
 * next month, a day the business is closed becomes its next open day, and
 * without a time it is `defaultTime`.
 */
export function namedDayToTime(
  named: NamedDay,
  hours: WorkingHours,
  defaultTime: string,
  now: Date = new Date(),
): Date | null {
  const { timezone } = hours
  const local = wallClock(now.getTime(), timezone)
  const today = Math.floor(local / DAY_MS) * DAY_MS
  const date = new Date(today)
  const [year, month, dayOfMonth] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()]
  const time = /^([01]?\d|2[0-3]):[0-5]\d/.exec(named.time ?? '')?.[0]

  let day: number
  if (named.kind === 'in') {
    if (!isInt(named.amount, 0, 1000)) return null
    if (named.unit === 'hour') {
      return named.amount > 0 && named.amount <= 72
        ? new Date(now.getTime() + named.amount * 3_600_000)
        : null
    }
    // "Later today" without a time is no day to plan for.
    if (named.amount === 0 && !time) return null
    if (named.unit === 'month') day = monthDay(year, month + named.amount, dayOfMonth)
    else if (named.unit === 'week') day = today + named.amount * 7 * DAY_MS
    else if (named.unit === 'day') day = today + named.amount * DAY_MS
    else return null
  } else if (named.kind === 'weekday') {
    if (!isInt(named.weekday, 0, 6)) return null
    // Said on a Friday, "Friday" is the next one.
    day = today + (((named.weekday - date.getUTCDay() + 6) % 7) + 1) * DAY_MS
  } else if (named.kind === 'date') {
    if (!isInt(named.day, 1, 31)) return null
    if (named.month !== undefined) {
      if (!isInt(named.month, 1, 12)) return null
      const y = isInt(named.year, year, year + 2) ? named.year : year
      day = monthDay(y, named.month - 1, named.day)
      if (day < today && y === year) day = monthDay(year + 1, named.month - 1, named.day)
    } else {
      day = monthDay(year, month, named.day)
      if (day <= today) day = monthDay(year, month + 1, named.day)
    }
  } else {
    return null
  }

  if (day < today || day > today + MAX_DAYS_AHEAD * DAY_MS) return null
  // Today, the customer knows best.
  if (day > today && hours.send_days.length > 0) {
    while (!hours.send_days.includes(new Date(day).getUTCDay())) day += DAY_MS
  }
  const [hour, minute] = (time ?? defaultTime).split(':').map(Number)
  const at = new Date(fromWallClock(day + (hour * 60 + minute) * 60_000, timezone))
  return at.getTime() > now.getTime() ? at : null
}
