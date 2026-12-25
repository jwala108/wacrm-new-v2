import { MetaApiError, throwMetaError } from '@/lib/whatsapp/meta-api'
import { metaApiBase } from '@/lib/whatsapp/meta-version'

/** Where an ad sits in Meta. The WhatsApp message itself carries only the ad's id. */
export interface MetaAd {
  id: string
  name: string
  accountId: string
  adset: { id: string; name: string }
  campaign: { id: string; name: string }
}

export interface MetaAdSpend extends MetaAd {
  spend: number
  currency: string
  numbers: AdNumbers
  ranks: AdRanks
}

/** What can be added up over ads. Reach cannot: one person sees several ads. */
export interface AdNumbers {
  impressions: number
  clicks: number
  /** WhatsApp chats Meta counts as started by the ad. */
  chats: number
  watched25: number
  watched50: number
  watched75: number
  watched100: number
  /** Seconds, over all impressions. */
  watchTime: number
  likes: number
  comments: number
  shares: number
  saves: number
}

/** Meta's own words, such as ABOVE_AVERAGE. Null while there are too few impressions. */
export interface AdRanks {
  quality: string | null
  engagement: string | null
  conversion: string | null
}

interface Action {
  action_type: string
  value: string
}

interface InsightRow {
  ad_id: string
  ad_name: string
  adset_id: string
  adset_name: string
  campaign_id: string
  campaign_name: string
  spend?: string
  reach?: string
  account_currency: string
  impressions?: string
  inline_link_clicks?: string
  actions?: Action[]
  video_p25_watched_actions?: Action[]
  video_p50_watched_actions?: Action[]
  video_p75_watched_actions?: Action[]
  video_p100_watched_actions?: Action[]
  video_avg_time_watched_actions?: Action[]
  quality_ranking?: string
  engagement_rate_ranking?: string
  conversion_rate_ranking?: string
}

const COUNTS = 'impressions,inline_link_clicks,actions'
const NUMBERS = `${COUNTS},reach,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p100_watched_actions,video_avg_time_watched_actions,quality_ranking,engagement_rate_ranking,conversion_rate_ranking`

const did = (actions: Action[] | undefined, type: string) =>
  Number(actions?.find((a) => a.action_type === type)?.value ?? 0)
const chatsOf = (r: InsightRow) => did(r.actions, 'onsite_conversion.messaging_conversation_started_7d')
const rank = (value: string | undefined) => (!value || value === 'UNKNOWN' ? null : value)

const DAY = 86_400
const SPEND_FRESH = 600
const AT_ONCE = 10

// Names hardly change and spend is minutes behind anyway, so Next keeps the
// good answers. Failed ones are never kept.
async function get<T>(path: string, params: Record<string, string>, token: string, keep: number): Promise<T> {
  const res = await fetch(`${metaApiBase()}/${path}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` },
    next: { revalidate: keep },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  return (await res.json()) as T
}

/**
 * Name, ad set and campaign of each ad. One request per ad: Meta closed the
 * many-ids request (`?ids=`) to new uses with v27.0. An ad Meta does not
 * return is left out, and the first refusal is given back.
 */
export async function getMetaAds(
  ids: string[],
  token: string,
): Promise<{ ads: MetaAd[]; error: unknown }> {
  const ads: MetaAd[] = []
  let error: unknown = null
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    const results = await Promise.allSettled(
      ids.slice(i, i + AT_ONCE).map((id) =>
        get<Omit<MetaAd, 'accountId'> & { account_id: string }>(
          id,
          { fields: 'name,account_id,adset{id,name},campaign{id,name}' },
          token,
          DAY,
        ),
      ),
    )
    for (const r of results) {
      if (r.status === 'rejected') error ??= r.reason
      else if (r.value.campaign && r.value.adset) {
        const { account_id: accountId, ...ad } = r.value
        ads.push({ ...ad, accountId })
      }
    }
    // The token is dead for every ad.
    if (error instanceof MetaApiError && error.code === 190) break
  }
  return { ads, error }
}

/** The zone Meta counts the account's days in. Null when it does not say. */
export async function getMetaTimeZone(accountId: string, token: string): Promise<string | null> {
  try {
    const account = await get<{ timezone_name?: string }>(`act_${accountId}`, { fields: 'timezone_name' }, token, DAY)
    return account.timezone_name ?? null
  } catch {
    return null
  }
}

interface Period {
  since: string
  until: string
}

async function insights<Row>(
  accountId: string,
  /** Null for the whole ad account. */
  campaignIds: string[] | null,
  period: Period,
  token: string,
  params: Record<string, string>,
  adId?: string,
): Promise<Row[]> {
  const rows: Row[] = []
  let after: string | undefined
  do {
    const page: { data: Row[]; paging?: { next?: string; cursors?: { after?: string } } } = await get(
      `act_${accountId}/insights`,
      {
        ...params,
        time_range: JSON.stringify(period),
        filtering: JSON.stringify([
          ...(campaignIds ? [{ field: 'campaign.id', operator: 'IN', value: campaignIds }] : []),
          ...(adId ? [{ field: 'ad.id', operator: 'IN', value: [adId] }] : []),
        ]),
        limit: '500',
        ...(after ? { after } : {}),
      },
      token,
      SPEND_FRESH,
    )
    rows.push(...page.data)
    after = page.paging?.next ? page.paging.cursors?.after : undefined
  } while (after)
  return rows
}

/** What every ad of these campaigns cost and did, also the ads that brought nobody. */
export async function getMetaAdSpend(
  accountId: string,
  campaignIds: string[],
  period: Period,
  token: string,
): Promise<{ ads: MetaAdSpend[]; reach: Record<string, number> }> {
  const reachOf = (level: 'campaign' | 'adset') =>
    insights<InsightRow>(accountId, campaignIds, period, token, { level, fields: `${level}_id,reach` })
      .then((rows) => rows.map((r) => [`${level}:${r[`${level}_id`]}`, Number(r.reach ?? 0)] as const))
      .catch(() => [])
  const [rows, ...reach] = await Promise.all([
    insights<InsightRow>(accountId, campaignIds, period, token, {
      level: 'ad',
      fields: `ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,account_currency,${NUMBERS}`,
    }),
    reachOf('campaign'),
    reachOf('adset'),
  ])

  return {
    reach: Object.fromEntries([...reach.flat(), ...rows.map((r) => [`ad:${r.ad_id}`, Number(r.reach ?? 0)] as const)]),
    ads: rows.map((r) => {
      const impressions = Number(r.impressions ?? 0)
      return {
        id: r.ad_id,
        name: r.ad_name,
        accountId,
        adset: { id: r.adset_id, name: r.adset_name },
        campaign: { id: r.campaign_id, name: r.campaign_name },
        spend: Number(r.spend ?? 0),
        currency: r.account_currency,
        numbers: {
          impressions,
          clicks: Number(r.inline_link_clicks ?? 0),
          chats: chatsOf(r),
          watched25: did(r.video_p25_watched_actions, 'video_view'),
          watched50: did(r.video_p50_watched_actions, 'video_view'),
          watched75: did(r.video_p75_watched_actions, 'video_view'),
          watched100: did(r.video_p100_watched_actions, 'video_view'),
          watchTime: did(r.video_avg_time_watched_actions, 'video_view') * impressions,
          likes: did(r.actions, 'post_reaction'),
          comments: did(r.actions, 'comment'),
          shares: did(r.actions, 'post'),
          saves: did(r.actions, 'onsite_conversion.post_save'),
        },
        ranks: {
          quality: rank(r.quality_ranking),
          engagement: rank(r.engagement_rate_ranking),
          conversion: rank(r.conversion_rate_ranking),
        },
      }
    }),
  }
}

export const PEOPLE_BY = ['age', 'gender', 'device', 'time'] as const
export type PeopleBy = (typeof PEOPLE_BY)[number]

const BREAKDOWN = {
  age: 'age',
  gender: 'gender',
  device: 'device_platform',
  time: 'hourly_stats_aggregated_by_advertiser_time_zone',
} satisfies Record<PeopleBy, string>

export interface PeopleRow {
  /** Meta's word, such as "18-24" or "mobile_app"; for `time` the first hour of three. */
  key: string
  spend: number
  impressions: number
  clicks: number
  chats: number
}

/** Who saw the ads, or one ad. Meta tells this for clicks and chats, never for one lead. */
export async function getMetaPeople(
  accountId: string,
  campaignIds: string[],
  period: Period,
  token: string,
  by: PeopleBy,
  adId?: string,
): Promise<PeopleRow[]> {
  const field = BREAKDOWN[by]
  const rows = await insights<InsightRow & Record<string, string>>(accountId, campaignIds, period, token, {
    level: adId ? 'ad' : 'account',
    fields: `spend,${COUNTS}`,
    breakdowns: field,
  }, adId)
  return addPeople(
    rows.map((r) => ({
      key: by === 'time' ? String(Math.floor(Number(r[field].slice(0, 2)) / 3) * 3) : r[field],
      spend: Number(r.spend ?? 0),
      impressions: Number(r.impressions ?? 0),
      clicks: Number(r.inline_link_clicks ?? 0),
      chats: chatsOf(r),
    })),
  )
}

export function addPeople(rows: PeopleRow[]): PeopleRow[] {
  const sums = new Map<string, PeopleRow>()
  for (const r of rows) {
    const s = sums.get(r.key)
    if (!s) sums.set(r.key, { ...r })
    else for (const k of ['spend', 'impressions', 'clicks', 'chats'] as const) s[k] += r[k]
  }
  return [...sums.values()]
}

/** Spend of every ad of the account, with the ad set and campaign it belongs to. */
export async function getMetaSpendPerAd(accountId: string, period: Period, token: string) {
  const rows = await insights<InsightRow>(accountId, null, period, token, {
    level: 'ad',
    fields: 'ad_id,ad_name,adset_id,campaign_id,spend',
  })
  return rows.map((r) => ({
    adId: r.ad_id, name: r.ad_name, adsetId: r.adset_id, campaignId: r.campaign_id, spend: Number(r.spend ?? 0),
  }))
}
