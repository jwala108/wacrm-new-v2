import type { AdNumbers, AdRanks, MetaAd, MetaAdSpend } from './meta-ads'

export interface ReportStage {
  id: string
  name: string
  color: string
  /** The most one lead in this stage may cost. */
  target: number | null
}

/** From `ad_leads()` (migration 099). */
export interface AdLeads {
  onlyOwn: boolean
  stages: ReportStage[]
  /** Stages beside the path to a sale, such as Lost. */
  others: Omit<ReportStage, 'target'>[]
  ads: {
    id: string
    headline: string | null
    body: string | null
    leads: number
    won: number
    lost: number
    /** Leads that came at least as far as each stage. */
    reached: number[]
    /** Leads that are in each of `others` now. */
    inOthers: number[]
  }[]
}

export interface ReportAd {
  id: string
  /** Null: Meta did not tell. */
  name: string | null
  headline: string | null
  body: string | null
  adset: { id: string; name: string } | null
  campaign: { id: string; name: string } | null
  leads: number
  won: number
  lost: number
  reached: number[]
  /** Null: not known, which is not the same as free. */
  spend: number | null
  inOthers: number[]
  numbers: AdNumbers | null
  ranks: AdRanks | null
}

/**
 * Why spend is missing: `hidden` is for members who see only their own
 * leads, `mixed` for ads paid in more than one currency, `partial` when
 * Meta did not tell about some of the ads.
 */
export type SpendState = 'ok' | 'partial' | 'hidden' | 'not_connected' | 'token' | 'access' | 'mixed' | 'failed'

export interface AdReport {
  stages: ReportStage[]
  others: AdLeads['others']
  ads: ReportAd[]
  /** People reached by a campaign, ad set or ad, by the key of its row. */
  reach: Record<string, number>
  spend: SpendState
  currency: string | null
}

export function buildAds(counted: AdLeads, known: MetaAd[], spent: MetaAdSpend[] | null): ReportAd[] {
  const meta = new Map<string, MetaAd>([...known, ...(spent ?? [])].map((ad) => [ad.id, ad]))
  const cost = new Map((spent ?? []).map((ad) => [ad.id, ad]))
  const leads = new Map(counted.ads.map((ad) => [ad.id, ad]))
  const none = counted.stages.map(() => 0)

  return [...new Set([...leads.keys(), ...cost.keys()])]
    .map((id) => {
      const l = leads.get(id)
      const m = meta.get(id)
      return {
        id,
        name: m?.name ?? null,
        headline: l?.headline ?? null,
        body: l?.body ?? null,
        adset: m?.adset ?? null,
        campaign: m?.campaign ?? null,
        leads: l?.leads ?? 0,
        won: l?.won ?? 0,
        lost: l?.lost ?? 0,
        reached: l?.reached ?? none,
        spend: spent && m ? (cost.get(id)?.spend ?? 0) : null,
        inOthers: l?.inOthers ?? counted.others.map(() => 0),
        numbers: cost.get(id)?.numbers ?? null,
        ranks: cost.get(id)?.ranks ?? null,
      }
    })
    .filter((ad) => ad.leads > 0 || (ad.spend ?? 0) > 0)
}

export const REPORT_VIEWS = ['all', 'campaigns', 'adsets', 'ads'] as const
export type ReportView = (typeof REPORT_VIEWS)[number]

export interface ReportRow {
  key: string
  kind: 'campaign' | 'adset' | 'ad'
  depth: 0 | 1 | 2
  /** Null: Meta did not tell. */
  name: string | null
  /** Rows folded away with it. */
  parents: string[]
  ads: ReportAd[]
  leads: number
  won: number
  lost: number
  reached: number[]
  spend: number | null
  /** Like `reached`, for the ads whose spend is known: what a cost is worked out from. */
  paidFor: number[]
  inOthers: number[]
  numbers: AdNumbers | null
}

function addNumbers(ads: ReportAd[]): AdNumbers | null {
  const all = ads.flatMap((ad) => ad.numbers ?? [])
  if (!all.length) return null
  const total = { ...all[0] }
  for (const n of all.slice(1)) for (const k of Object.keys(total) as (keyof AdNumbers)[]) total[k] += n[k]
  return total
}

export function addUp(ads: ReportAd[]) {
  const sum = (pick: (ad: ReportAd) => number, of = ads) => of.reduce((n, ad) => n + pick(ad), 0)
  const paid = ads.filter((a) => a.spend !== null)
  const stages = ads[0]?.reached ?? []
  return {
    leads: sum((a) => a.leads),
    won: sum((a) => a.won),
    lost: sum((a) => a.lost),
    spend: paid.length ? sum((a) => a.spend ?? 0, paid) : null,
    reached: stages.map((_, i) => sum((a) => a.reached[i])),
    paidFor: stages.map((_, i) => sum((a) => a.reached[i], paid)),
    inOthers: (ads[0]?.inOthers ?? []).map((_, i) => sum((a) => a.inOthers[i])),
    numbers: addNumbers(ads),
  }
}

export function reportRows(ads: ReportAd[], view: ReportView): ReportRow[] {
  const group = (
    list: ReportAd[],
    kind: ReportRow['kind'],
    depth: ReportRow['depth'],
    parents: string[],
  ): ReportRow[] => {
    const groups = new Map<string, ReportAd[]>()
    for (const ad of list) {
      const id = kind === 'ad' ? ad.id : ((kind === 'adset' ? ad.adset : ad.campaign)?.id ?? 'unknown')
      groups.set(id, [...(groups.get(id) ?? []), ad])
    }
    return [...groups]
      .map(([id, of]) => ({
        key: `${kind}:${id}`,
        kind,
        depth,
        parents,
        name:
          kind === 'ad' ? (of[0].name ?? of[0].headline) : ((kind === 'adset' ? of[0].adset : of[0].campaign)?.name ?? null),
        ads: of,
        ...addUp(of),
      }))
      .sort((a, b) => b.leads - a.leads || (b.spend ?? 0) - (a.spend ?? 0))
  }

  if (view === 'campaigns') return group(ads, 'campaign', 0, [])
  if (view === 'adsets') return group(ads, 'adset', 0, [])
  if (view === 'ads') return group(ads, 'ad', 0, [])
  return group(ads, 'campaign', 0, []).flatMap((c) => [
    c,
    ...group(c.ads, 'adset', 1, [c.key]).flatMap((s) => [s, ...group(s.ads, 'ad', 2, [c.key, s.key])]),
  ])
}

/**
 * `over`: dearer than the target, also when the money of one lead is spent
 * and nobody came. `early`: nobody yet, and not enough spent to judge.
 */
export function judgeCost(spend: number, count: number, target: number | null): 'over' | 'early' | 'fine' {
  if (!target) return 'fine'
  if (count === 0) return spend >= target ? 'over' : 'early'
  return spend / count > target ? 'over' : 'fine'
}

/** The row where one lead of this stage cost least; none when there is nothing to compare. */
export function cheapestKey(rows: ReportRow[], stage: number): string | null {
  const paid = rows.flatMap((r) => (r.spend ? [{ key: r.key, spend: r.spend, count: r.paidFor[stage] }] : []))
  const best = paid.filter((r) => r.count > 0).sort((a, b) => a.spend / a.count - b.spend / b.count)[0]
  return paid.length > 1 && best ? best.key : null
}

export const NUMBER_GROUPS = {
  seen: ['impressions', 'reach', 'frequency', 'cpm'],
  clicked: ['clicks', 'ctr', 'cpc'],
  wrote: ['chats', 'costPerChat'],
  video: ['watched25', 'watched50', 'watched75', 'watched100', 'watchTime'],
  post: ['likes', 'comments', 'shares', 'saves'],
  ranks: ['quality', 'engagement', 'conversion'],
} as const
export type NumberKey = (typeof NUMBER_GROUPS)[keyof typeof NUMBER_GROUPS][number]
export type NumberKind = 'count' | 'money' | 'percent' | 'times' | 'seconds'

const KIND: Partial<Record<NumberKey, NumberKind>> = {
  frequency: 'times', cpm: 'money', ctr: 'percent', cpc: 'money', costPerChat: 'money', watchTime: 'seconds',
}

/** One of Meta's numbers for a row. Null where there is nothing to work it out from. */
export function metaNumber(
  row: Pick<ReportRow, 'key' | 'numbers' | 'spend'>,
  key: Exclude<NumberKey, keyof AdRanks>,
  reach: Record<string, number>,
): { value: number; kind: NumberKind } | null {
  const n = row.numbers
  if (!n) return null
  const per = (a: number | null | undefined, b: number | undefined) => (a != null && b ? a / b : null)
  const value =
    key === 'reach' ? (reach[row.key] ?? null)
    : key === 'frequency' ? per(n.impressions, reach[row.key])
    : key === 'cpm' ? per((row.spend ?? 0) * 1000, n.impressions)
    : key === 'ctr' ? per(n.clicks * 100, n.impressions)
    : key === 'cpc' ? per(row.spend, n.clicks)
    : key === 'costPerChat' ? per(row.spend, n.chats)
    : key === 'watchTime' ? per(n.watchTime, n.impressions)
    : n[key]
  return value === null ? null : { value, kind: KIND[key] ?? 'count' }
}
