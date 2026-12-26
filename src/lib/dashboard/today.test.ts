import { describe, expect, it } from 'vitest'

import type { AdReport, ReportAd } from '@/lib/ads/report'
import type { Board, Health } from './board'
import { featureHealth, todayItems, type Feature, type Today } from './today'

const board = (first: number, second: number) =>
  ({
    status: { whatsapp: { connected: true }, bot: { on: true, failed: 0 }, meta: { on: true, failed: 0 }, followUps: { on: true, problem: null } },
    funnel: { stages: [{ id: 'a', name: 'Enquiry', count: first }, { id: 'b', name: 'Qualified', count: second }] },
  }) as unknown as Board

const today = (over: Partial<Today> = {}): Today => ({
  waiting: { count: 0, name: null, since: null },
  hot: { count: 0, leads: [] },
  before: { leads: 0, second: 0 },
  goal: { goal: null, sold: 0 },
  works: { broadcasts: null, templates: { approved: 1, stopped: 0 }, score: { on: true, lastAt: null, behind: 0 }, phones: 1 },
  colors: {},
  pages: [],
  needs: 0,
  overdue: { count: 0, since: null },
  ...over,
})

const ad = (id: string, spend: number, qualified: number): ReportAd => ({
  id, name: `Ad ${id}`, headline: null, body: null, adset: { id: 's', name: 'S' }, campaign: { id: 'c', name: 'C' },
  leads: 20, won: 0, lost: 0, reached: [20, qualified], spend, inOthers: [], numbers: null, ranks: null,
})
const report = (ads: ReportAd[], spend: AdReport['spend'] = 'ok'): AdReport => ({
  stages: [{ id: 'a', name: 'Enquiry', color: '', target: null }, { id: 'b', name: 'Qualified', color: '', target: 600 }], others: [], reach: {}, ads, spend, currency: 'INR',
})

const fine = featureHealth(board(0, 0), today(), 'connected', null)
const ids = (b: Board, t: Today, r: AdReport | null = null, health: Record<Feature | 'whatsapp', Health> = fine) =>
  todayItems(b, t, health, r).map((i) => i.id)

describe('featureHealth', () => {
  it('tells a feature that is off from one that is broken', () => {
    const works = { broadcasts: null, templates: { approved: 0, stopped: 2 }, score: { on: true, lastAt: null, behind: 3 }, phones: 0 }
    expect(featureHealth(board(0, 0), today({ works }), 'connected', report([], 'access'))).toMatchObject({
      whatsapp: 'good', broadcasts: 'off', templates: 'bad', score: 'bad', phones: 'off', adReport: 'bad',
    })
    const sent = { ...works, templates: { approved: 0, stopped: 0 }, broadcasts: { status: 'sent' as const, at: '', sent: 2, failed: 9 } }
    expect(featureHealth(board(0, 0), today({ works: sent }), 'connected', null)).toMatchObject({ broadcasts: 'bad', templates: 'off', adReport: 'off' })
    // Meta was never asked about the cost, so there is no tick.
    expect(featureHealth(board(0, 0), today(), 'connected', report([ad('1', 0, 0)], 'hidden')).adReport).toBe('off')
    expect(featureHealth(board(0, 0), today(), 'connected', report([{ ...ad('1', 0, 0), spend: null }])).adReport).toBe('off')
    expect(featureHealth(board(0, 0), today(), 'connected', report([ad('1', 0, 0)])).adReport).toBe('good')
  })
})

describe('a number that is not connected', () => {
  const lost = (hasConversations: boolean) => {
    const b = board(0, 0)
    return { ...b, status: { ...b.status, whatsapp: { connected: false }, followUps: { on: false, problem: null } }, setup: { hasConversations } } as unknown as Board
  }

  it('is off in a new account and broken where customers already write', () => {
    expect(ids(lost(false), today(), null, featureHealth(lost(false), today(), 'disconnected', null))).toEqual([])
    expect(ids(lost(true), today(), null, featureHealth(lost(true), today(), 'disconnected', null))).toEqual(['stop:whatsapp'])
  })
})

describe('todayItems', () => {
  it('shows the leads that need a person and the late tasks', () => {
    expect(ids(board(0, 0), today({ needs: 2, overdue: { count: 1, since: '' } }))).toEqual(['needs', 'overdue'])
  })

  it('puts what stopped first, and the follow-ups under the number that stopped them', () => {
    const health = featureHealth(board(0, 0), today(), 'disconnected', null)
    expect(health.followUps).toBe('bad')
    expect(ids(board(0, 0), today({ waiting: { count: 2, name: 'A', since: '' } }), null, health)).toEqual(['stop:whatsapp', 'late'])
  })

  it('compares two periods only when both have enough leads', () => {
    const before = { leads: 40, second: 20 }
    expect(ids(board(40, 10), today({ before }))).toEqual(['few'])
    expect(ids(board(40, 16), today({ before }))).toEqual([])
    expect(ids(board(19, 0), today({ before }))).toEqual([])
    expect(ids(board(40, 0), today({ before: { leads: 19, second: 19 } }))).toEqual([])
  })

  it('names the dearest and the best ad, and only when spend is known', () => {
    const ads = [ad('1', 9000, 5), ad('2', 9000, 3), ad('3', 1500, 5), ad('4', 200, 4)]
    expect(ids(board(0, 0), today(), report(ads))).toEqual(['cost:ad:2', 'well:ad:3'])
    expect(ids(board(0, 0), today(), report(ads, 'partial'))).toEqual([])
  })
})
