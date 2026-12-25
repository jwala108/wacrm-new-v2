import { describe, expect, it } from 'vitest'

import { costPerDay, dailyTotal, overLimit, toEntity, type AdEntity, type Level } from './control'
import { newlyRejected } from './watch'

const make = (id: string, level: Level, over: Partial<AdEntity> = {}): AdEntity => ({
  id, level, name: id, on: true, state: 'running', budget: null, lifetime: null, campaignId: id, adsetId: null, why: null, ...over,
})
// c1 has its own budget, c2 leaves it to its ad sets.
const ads = [
  make('c1', 'campaign', { budget: 1200 }),
  make('s1', 'adset', { campaignId: 'c1' }),
  make('c2', 'campaign'),
  make('s2', 'adset', { campaignId: 'c2', budget: 300 }),
  make('s3', 'adset', { campaignId: 'c2', budget: 700, on: false }),
  make('c3', 'campaign', { budget: 900, on: false }),
  make('a3', 'ad', { campaignId: 'c2', adsetId: 's3', on: false }),
]
const by = (id: string) => ads.find((e) => e.id === id)!

describe('daily limit', () => {
  it('adds up what is on', () => expect(dailyTotal(ads)).toBe(1500))
  it.each([
    ['fits exactly', 's3', { on: true }, 2200, null],
    ['a campaign too many', 'c3', { on: true }, 2000, 2400],
    ['an ad set too many', 's3', { on: true }, 2000, 2200],
    ['a bigger budget', 'c1', { budget: 1800 }, 2000, 2100],
    ['less, though still over', 'c1', { budget: 1000 }, 500, null],
    ['off, though still over', 's2', { on: false }, 500, null],
    ['budget of one that is off', 'c3', { budget: 9000 }, 2000, null],
  ] as const)('%s', (_, id, change, limit, want) => expect(overLimit(ads, id, change, limit)).toBe(want))
  it('knows what one switch costs a day', () => {
    expect(costPerDay(by('c3'), ads)).toBe(900)
    expect(costPerDay(by('c2'), ads)).toBe(300)
    expect(costPerDay(by('s1'), ads)).toBe(1200)
    expect(costPerDay(by('a3'), ads)).toBe(700)
    expect(costPerDay(make('c9', 'campaign', { lifetime: 5000 }), ads)).toBeNull()
  })
})

describe('toEntity', () => {
  const meta = { id: '1', name: 'A', account_id: '5', status: 'ACTIVE', effective_status: 'ACTIVE' }
  it('reads money in coins, except where there are none', () => {
    expect(toEntity({ ...meta, daily_budget: '120050', lifetime_budget: '0' }, 'campaign', 'INR')).toMatchObject({ budget: 1200.5, lifetime: null })
    expect(toEntity({ ...meta, daily_budget: '5000' }, 'adset', 'JPY').budget).toBe(5000)
  })
  it('keeps the reason of a rejected ad', () => {
    expect(toEntity({ ...meta, effective_status: 'DISAPPROVED', ad_review_feedback: { global: { Misleading: 'No promises.' } } }, 'ad', 'INR'))
      .toMatchObject({ on: true, state: 'rejected', why: 'Misleading: No promises.' })
    expect(toEntity({ ...meta, effective_status: 'SOMETHING_NEW' }, 'ad', 'INR').state).toBe('problem')
  })
})

it('tells about each rejected ad once, and not on the first look', () => {
  const rejected = [make('1', 'ad', { state: 'rejected' }), make('2', 'ad', { state: 'rejected' }), make('3', 'ad')]
  expect(newlyRejected(rejected, null)).toEqual([])
  expect(newlyRejected(rejected, ['1']).map((a) => a.id)).toEqual(['2'])
})
