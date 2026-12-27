import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { costRows } from './meta-costs'
import { aiCost, USD_INR } from './prices'
import { daysBetween, periodDays, readLimits, rupees } from './spend'
import { recordCharge } from './whatsapp-charges'
import { getPricingAnalytics } from '@/lib/whatsapp/meta-api'

describe('periodDays', () => {
  it('compares with the same days of a shorter month', () => {
    expect(periodDays('month', '2027-03-31')).toEqual({ from: '2027-03-01', to: '2027-03-31', before: { from: '2027-02-01', to: '2027-02-28' } })
    expect(periodDays('month', '2027-01-02').before).toEqual({ from: '2026-12-01', to: '2026-12-02' })
  })
  it('knows last month and the last 7 days over a new year', () => {
    expect(periodDays('last', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31', before: null })
    const week = periodDays('week', '2027-01-03')
    expect(daysBetween(week.from, week.to)).toHaveLength(7)
    expect(week.from).toBe('2026-12-28')
  })
})

describe('aiCost', () => {
  const usage = { promptTokens: 1_000_000, completionTokens: 100_000, totalTokens: 1_200_000 }
  it('takes what the AI company says', () =>
    expect(aiCost('any/model', { ...usage, costUsd: 0.5 })).toEqual({ cost_inr: 0.5 * USD_INR, cost_told: true }))
  it('counts thinking as writing, whatever the prefix', () => {
    const cost = (0.3 + 0.2 * 2.5) * USD_INR
    expect(aiCost('gemini-3.5-flash-lite', usage).cost_inr).toBeCloseTo(cost)
    expect(aiCost('google/gemini-3.5-flash-lite', usage).cost_inr).toBeCloseTo(cost)
  })
  it('does not guess', () => expect(aiCost('new-model', usage)).toEqual({ cost_inr: null, cost_told: false }))
})

describe('recordCharge', () => {
  const save = async (status: object) => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db = { from: () => ({ upsert }) } as unknown as SupabaseClient
    await recordCharge(db, 'a', { id: 'wamid.1', status: 'delivered', timestamp: '1798362000', recipient_id: '919812345678', ...status })
    return upsert.mock.calls[0]?.[0]
  }
  const pricing = { billable: true, type: 'regular', category: 'marketing' }
  it('saves the price in India once it is delivered', async () => {
    expect(await save({ pricing })).toMatchObject({ kind: 'marketing', free: false, cost_inr: 0.8631 })
    expect(await save({ pricing, status: 'sent' })).toBeUndefined()
    expect(await save({})).toBeUndefined()
  })
  it('keeps free ones at zero and foreign ones without a price', async () => {
    expect(await save({ pricing: { billable: false, type: 'free_customer_service', category: 'service' } })).toMatchObject({ kind: 'service', free: true, cost_inr: 0 })
    expect(await save({ pricing: { billable: false, type: 'free_entry_point', category: 'service' } })).toMatchObject({ kind: 'ads', free: true })
    expect(await save({ pricing, recipient_id: '15551234567' })).toMatchObject({ cost_inr: null })
    expect(await save({ pricing: { ...pricing, category: 'authentication-international' } })).toMatchObject({ kind: 'authentication', cost_inr: null })
  })
})

describe('costRows', () => {
  const at = Date.parse('2026-12-20T18:30:00Z') / 1000 // midnight in India
  const point = { start: at, country: 'IN', pricing_type: 'REGULAR' as const, pricing_category: 'MARKETING', volume: 10, cost: 8.6 }
  it('adds up a day and turns dollars into rupees', () => {
    expect(costRows([point, { ...point, pricing_category: 'MARKETING_LITE' }], 'INR', 'Asia/Kolkata'))
      .toEqual([{ day: '2026-12-21', kind: 'marketing', free: false, messages: 20, cost_inr: 17.2 }])
    expect(costRows([point], 'USD', 'Asia/Kolkata')[0].cost_inr).toBeCloseTo(8.6 * USD_INR)
  })
  it('uses the price list when a partner pays Meta, and says when it cannot', () => {
    expect(costRows([{ ...point, cost: undefined }], 'INR', 'Asia/Kolkata')[0].cost_inr).toBeCloseTo(8.631)
    expect(costRows([{ ...point, cost: undefined, country: 'US' }], 'INR', 'Asia/Kolkata')[0].cost_inr).toBeNull()
  })
})

describe('limits and money', () => {
  const limits = { total: 5000, whatsapp: null, ai: 200, alert_at: [100, 75, 5], whatsapp_stop: false, ai_stop: true }
  it('takes only real limits', () => {
    expect(readLimits(limits)).toEqual({ ...limits, alert_at: [75, 100] })
    for (const bad of [null, {}, { ...limits, total: 0 }, { ...limits, ai: '5' }, { ...limits, total: NaN }, { ...limits, ai_stop: 1 }]) expect(readLimits(bad)).toBeNull()
  })
  it('does not call a small cost nothing', () => {
    expect(rupees(0.004)).toBe('< ₹0.01')
    expect(rupees(0)).toBe('₹0.00')
    expect(rupees(123456.5)).toBe('₹1,23,456.50')
  })
})

describe('getPricingAnalytics', () => {
  it('sends its lists with quotes, which Meta insists on', async () => {
    const fetched = vi.fn<typeof fetch>(async () => Response.json({ currency: 'INR' }))
    vi.stubGlobal('fetch', fetched)
    await getPricingAnalytics({ wabaId: '1', accessToken: 't', phone: '919876543210', start: 1, end: 2 })
    vi.unstubAllGlobals()
    const fields = new URL(String(fetched.mock.calls[0][0])).searchParams.get('fields')!
    expect([...fields.matchAll(/\((\[.*?\])\)/g)].map((m) => JSON.parse(m[1]))).toEqual([
      ['919876543210'], ['COST', 'VOLUME'], ['PRICING_CATEGORY', 'PRICING_TYPE', 'COUNTRY'],
    ])
  })
})
