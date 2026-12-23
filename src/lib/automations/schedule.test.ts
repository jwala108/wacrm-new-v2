import { describe, expect, it } from 'vitest'

import { isTimeBasedConfig, nextRunAt } from './schedule'

const config = {
  days: [1, 2, 3, 4, 5],
  time: '10:00',
  timezone: 'Asia/Kolkata',
  audience: 'stage' as const,
  audience_id: 's1',
}
const next = (over: object, after: string) =>
  nextRunAt({ ...config, ...over }, new Date(after))?.toISOString()

describe('nextRunAt', () => {
  it('uses the chosen time zone', () => {
    // Wednesday 09:00 in India.
    expect(next({}, '2026-12-23T03:30:00Z')).toBe('2026-12-23T04:30:00.000Z')
  })
  it('goes to the next chosen day once the time has passed', () => {
    expect(next({}, '2026-12-23T04:30:00Z')).toBe('2026-12-24T04:30:00.000Z')
    // Friday noon: Monday is next.
    expect(next({}, '2026-12-25T06:30:00Z')).toBe('2026-12-28T04:30:00.000Z')
    expect(next({ days: [3] }, '2026-12-23T04:30:00Z')).toBe('2026-12-30T04:30:00.000Z')
  })
  it('keeps the wall clock time across a clock change', () => {
    const berlin = { timezone: 'Europe/Berlin', days: [0, 1, 2, 3, 4, 5, 6], time: '09:00' }
    expect(next(berlin, '2026-03-28T09:00:00Z')).toBe('2026-03-29T07:00:00.000Z')
    expect(next(berlin, '2026-10-24T08:00:00Z')).toBe('2026-10-25T08:00:00.000Z')
  })
})

describe('isTimeBasedConfig', () => {
  it('refuses anything incomplete', () => {
    expect(isTimeBasedConfig(config)).toBe(true)
    for (const bad of [
      { days: [] },
      { days: [7] },
      { time: '24:00' },
      { timezone: 'Mars/Base' },
      { audience: 'all' },
      { audience_id: '' },
    ]) {
      expect(isTimeBasedConfig({ ...config, ...bad })).toBe(false)
    }
    expect(isTimeBasedConfig({ schedule: '0 9 * * *' })).toBe(false)
  })
})
