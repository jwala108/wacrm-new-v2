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
}

interface InsightRow {
  ad_id: string
  ad_name: string
  adset_id: string
  adset_name: string
  campaign_id: string
  campaign_name: string
  spend?: string
  account_currency: string
}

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

/** What every ad of these campaigns cost, also the ads that brought nobody. */
export async function getMetaAdSpend(
  accountId: string,
  campaignIds: string[],
  period: { since: string; until: string },
  token: string,
): Promise<MetaAdSpend[]> {
  const rows: InsightRow[] = []
  let after: string | undefined
  do {
    const page: { data: InsightRow[]; paging?: { next?: string; cursors?: { after?: string } } } = await get(
      `act_${accountId}/insights`,
      {
        level: 'ad',
        fields: 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,account_currency',
        time_range: JSON.stringify(period),
        filtering: JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: campaignIds }]),
        limit: '500',
        ...(after ? { after } : {}),
      },
      token,
      SPEND_FRESH,
    )
    rows.push(...page.data)
    after = page.paging?.next ? page.paging.cursors?.after : undefined
  } while (after)

  return rows.map((r) => ({
    id: r.ad_id,
    name: r.ad_name,
    accountId,
    adset: { id: r.adset_id, name: r.adset_name },
    campaign: { id: r.campaign_id, name: r.campaign_name },
    spend: Number(r.spend ?? 0),
    currency: r.account_currency,
  }))
}
