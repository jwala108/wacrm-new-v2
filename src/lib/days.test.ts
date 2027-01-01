import { describe, expect, it } from 'vitest'

import { soonDays } from './days'

describe('soonDays', () => {
  it('takes tomorrow, three days and a week', () => {
    // 2026-01-05 is a Monday.
    expect(soonDays('2026-01-05', [0, 1, 2, 3, 4, 5, 6])).toEqual([
      { day: '2026-01-06', away: 1 },
      { day: '2026-01-08', away: 3 },
      { day: '2026-01-12', away: 7 },
    ])
  })

  it('moves a closed day on, and shows no day twice', () => {
    // Friday, closed on Saturday and Sunday: +1 and +3 are both Monday.
    expect(soonDays('2026-01-09', [1, 2, 3, 4, 5])).toEqual([
      { day: '2026-01-12', away: 3 },
      { day: '2026-01-16', away: 7 },
    ])
  })

  it('has nothing when the business never works', () => {
    expect(soonDays('2026-01-05', [])).toEqual([])
  })
})
