import type { MetaAd, MetaAdSpend } from './meta-ads'

export interface ReportStage {
  id: string
  name: string
  /** The most one lead in this stage may cost. */
  target: number | null
}

/** From `ad_leads()` (migration 092). */
export interface AdLeads {
  since: string
  until: string
  onlyOwn: boolean
  stages: ReportStage[]
  ads: {
    id: string
    headline: string | null
    body: string | null
    leads: number
    won: number
    lost: number
    /** Leads that came at least as far as each stage. */
    reached: number[]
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
}

/**
 * Why spend is missing: `hidden` is for members who see only their own
 * leads, `mixed` for ads paid in more than one currency, `partial` when
 * Meta did not tell about some of the ads.
 */
export type SpendState = 'ok' | 'partial' | 'hidden' | 'not_connected' | 'token' | 'access' | 'mixed' | 'failed'

export interface AdReport {
  stages: ReportStage[]
  ads: ReportAd[]
  spend: SpendState
  currency: string | null
}

export function buildAds(counted: AdLeads, known: MetaAd[], spent: MetaAdSpend[] | null): ReportAd[] {
  const meta = new Map<string, MetaAd>([...known, ...(spent ?? [])].map((ad) => [ad.id, ad]))
  const cost = new Map((spent ?? []).map((ad) => [ad.id, ad.spend]))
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
        spend: spent && m ? (cost.get(id) ?? 0) : null,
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
