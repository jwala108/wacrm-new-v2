import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AdAccount, AdEntity } from './control'

const meta = vi.hoisted(() => ({ change: vi.fn(), entity: vi.fn(), spend: vi.fn(), tell: vi.fn() }))
vi.mock('./control', () => ({ changeEntity: meta.change, getEntity: meta.entity }))
vi.mock('./meta-ads', () => ({ getMetaSpendPerAd: meta.spend, getMetaTimeZone: async () => 'Asia/Kolkata' }))
vi.mock('./tell', () => ({ tellAboutAds: meta.tell }))
vi.mock('@/lib/account/log-team', () => ({ logTeam: vi.fn() }))

import { catches, checkRules, type AdRule } from './rules'

const ad = (spend: number, leads = 0, stages: Record<string, number> = {}) => ({ id: '1', name: 'A', spend, leads, stages })

describe('catches', () => {
  const cost = { stage_id: 'q', cost: 600, spent: 1000 }
  it('judges the cost of one lead only after enough was spent', () => {
    expect(catches(cost, ad(999, 1, { q: 0 }))).toBe(false)
    expect(catches(cost, ad(1300, 5, { q: 2 }))).toBe(true)
    expect(catches(cost, ad(1200, 5, { q: 2 }))).toBe(false)
  })
  it('takes all that was spent as the cost while the stage is empty', () => {
    expect(catches(cost, ad(1000, 5, {}))).toBe(true)
    expect(catches({ ...cost, cost: 2000 }, ad(1000, 5, {}))).toBe(false)
  })
  it('without a stage catches only ads that bring nobody', () => {
    const none = { stage_id: null, cost: null, spent: 600 }
    expect(catches(none, ad(600))).toBe(true)
    expect(catches(none, ad(5000, 1))).toBe(false)
  })
})

describe('checkRules', () => {
  const saved: unknown[] = []
  const db = (rule: AdRule) => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ order: async () => ({ data: [rule], error: null }) }) }) }),
      update: (row: unknown) => ({ eq: async () => (saved.push(row), { error: null }) }),
    }),
    rpc: async () => ({ data: {}, error: null }),
  }) as never
  const rule = (more: Partial<AdRule>): AdRule => ({
    id: 'r', stage_id: null, cost: null, spent: 600, action: 'off', is_on: true, caught: [], created_at: '2026-01-01T00:00:00Z', ...more,
  })
  const account = { id: '5' } as AdAccount
  const running = (id: string) => ({ id, state: 'running' }) as AdEntity
  const run = (r: AdRule, can: boolean, ads = [running('1')]) => checkRules(db(r), 'a', account, 't', ads, can)

  beforeEach(() => {
    vi.clearAllMocks()
    saved.length = 0
    meta.spend.mockResolvedValue([{ adId: '1', name: 'A', spend: 900 }])
    meta.entity.mockResolvedValue({ on: true })
  })

  it('turns the ad off and says so', async () => {
    await run(rule({}), true)
    expect(meta.change).toHaveBeenCalledWith(account, 't', '1', { on: false })
    expect(meta.tell.mock.calls.map((c) => c[2])).toEqual(['rule_off'])
  })

  it.each([
    ['in its first two weeks', rule({ created_at: new Date().toISOString() }), true],
    ['while changing ads is not allowed', rule({}), false],
    ['when it is a rule that tells', rule({ action: 'tell' }), true],
  ])('only tells %s', async (_, r, can) => {
    await run(r, can)
    expect(meta.change).not.toHaveBeenCalled()
    expect(meta.tell.mock.calls.map((c) => c[2])).toEqual(['rule'])
    expect(saved).toEqual([{ caught: ['1'] }])
  })

  it('tells about an ad once, and leaves ads alone that do not run', async () => {
    await run(rule({ action: 'tell', caught: ['1'] }), true)
    await run(rule({}), true, [{ id: '1', state: 'off' } as AdEntity])
    expect(meta.tell).not.toHaveBeenCalled()
    expect(meta.change).not.toHaveBeenCalled()
  })

  it('tells when Meta refuses to turn it off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    meta.change.mockRejectedValueOnce(new Error('no'))
    await run(rule({}), true)
    expect(meta.tell.mock.calls.map((c) => c[2])).toEqual(['rule'])
  })
})
