import type { TimeBasedTriggerConfig } from '@/types'
import { isValidTimeZone } from './time-of-day'

const DAY_MS = 86_400_000

export function isTimeBasedConfig(value: unknown): value is TimeBasedTriggerConfig {
  const c = (value ?? {}) as Partial<TimeBasedTriggerConfig>
  return (
    Array.isArray(c.days) &&
    c.days.length > 0 &&
    c.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) &&
    typeof c.time === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(c.time) &&
    isValidTimeZone(c.timezone) &&
    (c.audience === 'tag' || c.audience === 'stage') &&
    typeof c.audience_id === 'string' &&
    c.audience_id.length > 0
  )
}

/** The wall clock of `at` in `timeZone`, written as if it were UTC. */
export function wallClock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at)
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
}

export function fromWallClock(wall: number, timeZone: string): number {
  // Twice: the first guess can sit on the other side of a clock change.
  let at = wall
  for (let i = 0; i < 2; i++) at += wall - wallClock(at, timeZone)
  return at
}

/** The first chosen day and time after `after`. */
export function nextRunAt(config: TimeBasedTriggerConfig, after: Date = new Date()): Date | null {
  if (!isTimeBasedConfig(config)) return null
  const [hour, minute] = config.time.split(':').map(Number)
  const today = Math.floor(wallClock(after.getTime(), config.timezone) / DAY_MS) * DAY_MS
  for (let i = 0; i <= 7; i++) {
    const day = today + i * DAY_MS
    if (!config.days.includes(new Date(day).getUTCDay())) continue
    const at = fromWallClock(day + (hour * 60 + minute) * 60_000, config.timezone)
    if (at > after.getTime()) return new Date(at)
  }
  return null
}

/** What `automations.next_run_at` must hold after a change. */
export function nextRunFor(
  triggerType: string,
  triggerConfig: unknown,
  isActive: boolean,
): string | null {
  if (!isActive || triggerType !== 'time_based' || !isTimeBasedConfig(triggerConfig)) return null
  return nextRunAt(triggerConfig)?.toISOString() ?? null
}
