import { describe, expect, it } from 'vitest'

import { parsePeriod, periodParam, presetDays } from './period'

describe('presetDays', () => {
  // A Thursday.
  it.each([
    ['today', '2026-12-24', '2026-12-24'],
    ['yesterday', '2026-12-23', '2026-12-23'],
    ['last7', '2026-12-18', '2026-12-24'],
    ['last90', '2026-09-26', '2026-12-24'],
    ['thisWeek', '2026-12-21', '2026-12-24'],
    ['lastWeek', '2026-12-14', '2026-12-20'],
    ['thisMonth', '2026-12-01', '2026-12-24'],
    ['lastMonth', '2026-11-01', '2026-11-30'],
  ] as const)('%s', (preset, from, to) => {
    expect(presetDays(preset, '2026-12-24')).toEqual({ from, to })
  })

  it('crosses a year, and a Sunday still belongs to its week', () => {
    expect(presetDays('lastMonth', '2027-01-03')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(presetDays('thisWeek', '2027-01-03')).toEqual({ from: '2026-12-28', to: '2027-01-03' })
  })
})

describe('parsePeriod', () => {
  const read = (raw: string | null) => parsePeriod(raw, '2026-12-24')

  it('reads a preset and picked dates, and writes them back', () => {
    for (const raw of ['lastWeek', '2026-12-05_2026-12-12', '2026-12-05_2026-12-05']) {
      expect(periodParam(read(raw))).toBe(raw)
    }
  })

  it.each([
    null, '365', '2026-12-12_2026-12-05', '2026-12-20_2026-12-25', '2026-02-30_2026-03-02', '2026-12-05', '2020-01-01_2026-12-01',
  ])('%s is the last 7 days', (raw) => {
    expect(read(raw)).toMatchObject({ preset: 'last7', from: '2026-12-18' })
  })
})
