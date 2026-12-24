import { describe, expect, it } from 'vitest'

import type { MetaAd, MetaAdSpend } from './meta-ads'
import { addUp, buildAds, cheapestKey, judgeCost, reportRows, type AdLeads } from './report'

const place = (id: string, adset: string, campaign: string): MetaAd => ({
  id,
  name: `ad ${id}`,
  accountId: '9',
  adset: { id: adset, name: `set ${adset}` },
  campaign: { id: campaign, name: `campaign ${campaign}` },
})
const cost = (ad: MetaAd, spend: number): MetaAdSpend => ({ ...ad, spend, currency: 'INR' })
const lead = (id: string, reached: number[], won = 0, lost = 0) => ({
  id, headline: `headline ${id}`, body: null, leads: reached[0], won, lost, reached,
})
const counted = (...ads: AdLeads['ads']): AdLeads => ({
  since: '2026-12-18',
  until: '2026-12-24',
  onlyOwn: false,
  stages: [
    { id: 's1', name: 'Enquiry', target: 180 },
    { id: 's2', name: 'Converted', target: null },
  ],
  ads,
})

const [a, b, c, silent] = [place('1', 'x', 'C'), place('2', 'x', 'C'), place('3', 'y', 'C'), place('4', 'y', 'C')]

describe('buildAds', () => {
  it('puts leads and spend together, also for an ad that brought nobody', () => {
    const ads = buildAds(counted(lead('1', [10, 2])), [a], [cost(a, 500), cost(silent, 90)])
    expect(ads.map((ad) => [ad.id, ad.leads, ad.spend])).toEqual([['1', 10, 500], ['4', 0, 90]])
    expect(ads[1]).toMatchObject({ name: 'ad 4', reached: [0, 0], campaign: { name: 'campaign C' } })
  })

  it('leaves out an ad with neither leads nor spend in the period', () => {
    expect(buildAds(counted(lead('1', [0, 0])), [a], [])).toEqual([])
  })

  it('does not take unknown spend for free', () => {
    const ads = buildAds(counted(lead('1', [10, 2]), lead('unknown', [5, 1])), [a], [cost(a, 500)])
    expect(ads[1]).toMatchObject({ name: null, spend: null })
    expect(addUp(ads)).toMatchObject({ leads: 15, spend: 500, reached: [15, 3], paidFor: [10, 2] })
    expect(addUp(buildAds(counted(lead('1', [10, 2])), [a], null)).spend).toBeNull()
  })
})

describe('reportRows', () => {
  const ads = buildAds(
    counted(lead('1', [4, 1]), lead('2', [6, 0]), lead('3', [20, 3]), lead('unknown', [1, 0])),
    [a, b, c],
    [cost(a, 400), cost(b, 900), cost(c, 1000)],
  )

  it('nests campaign, ad set and ad, most leads first', () => {
    expect(reportRows(ads, 'all').map((r) => [r.depth, r.key, r.leads, r.spend])).toEqual([
      [0, 'campaign:C', 30, 2300],
      [1, 'adset:y', 20, 1000],
      [2, 'ad:3', 20, 1000],
      [1, 'adset:x', 10, 1300],
      [2, 'ad:2', 6, 900],
      [2, 'ad:1', 4, 400],
      [0, 'campaign:unknown', 1, null],
      [1, 'adset:unknown', 1, null],
      [2, 'ad:unknown', 1, null],
    ])
    expect(reportRows(ads, 'all')[5].parents).toEqual(['campaign:C', 'adset:x'])
  })

  it('lists one level alone', () => {
    expect(reportRows(ads, 'adsets').map((r) => r.key)).toEqual(['adset:y', 'adset:x', 'adset:unknown'])
    expect(reportRows(ads, 'ads').at(-1)?.name).toBe('headline unknown')
  })

  it('finds the cheapest for a stage', () => {
    const rows = reportRows(ads, 'ads')
    expect(cheapestKey(rows, 0)).toBe('ad:3')
    expect(cheapestKey(rows, 1)).toBe('ad:3')
    expect(cheapestKey(rows.slice(0, 1), 0)).toBeNull()
  })
})

describe('judgeCost', () => {
  it.each([
    ['no target', 900, 1, null, 'fine'],
    ['on target', 180, 1, 180, 'fine'],
    ['over', 181, 1, 180, 'over'],
    ['nobody, little spent', 179, 0, 180, 'early'],
    ['nobody, and a lead is paid for', 180, 0, 180, 'over'],
  ] as const)('%s', (_, spend, count, target, want) => {
    expect(judgeCost(spend, count, target)).toBe(want)
  })
})
