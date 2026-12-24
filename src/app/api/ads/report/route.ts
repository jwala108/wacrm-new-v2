import { NextResponse } from 'next/server'

import { getMetaAds, getMetaAdSpend, getMetaTimeZone, type MetaAd, type MetaAdSpend } from '@/lib/ads/meta-ads'
import { buildAds, type AdLeads, type AdReport, type SpendState } from '@/lib/ads/report'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

function stateOf(error: unknown): SpendState {
  if (!(error instanceof MetaApiError)) return 'failed'
  if (error.code === 190) return 'token'
  // 100 with "does not exist or missing permissions" is how Meta answers for
  // an ad the token may not see.
  const code = error.code ?? 0
  return code === 10 || code === 100 || (code >= 200 && code < 300) ? 'access' : 'failed'
}

/**
 * Leads per ad from the CRM, with campaign, ad set, ad name and spend from
 * Meta. Without Meta the leads still come, and `spend` says what is wrong.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    const limit = checkRateLimit(`ad-report:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)

    const params = new URL(request.url).searchParams
    const from = params.get('from') ?? ''
    const to = params.get('to') ?? ''
    const tz = params.get('tz') ?? 'UTC'
    const countLeads = (p_tz: string) => supabase.rpc('ad_leads', { p_from: from, p_to: to, p_tz })
    const { data, error } = await countLeads(tz)
    if (error) {
      console.error('[ads/report] ad_leads failed:', error.message)
      return NextResponse.json({ error: 'Could not load the report' }, { status: error.code?.startsWith('22') ? 400 : 500 })
    }
    let counted = data as AdLeads

    const reply = (spend: SpendState, known: MetaAd[] = [], spent: MetaAdSpend[] | null = null) =>
      NextResponse.json({
        stages: counted.stages,
        ads: buildAds(counted, known, spent),
        spend,
        currency: spent?.[0]?.currency ?? null,
      } satisfies AdReport)

    const ids = counted.ads.map((ad) => ad.id).filter((id) => /^\d+$/.test(id))
    if (ids.length === 0) return reply(counted.onlyOwn ? 'hidden' : 'ok')

    const { data: config } = await supabase
      .from('whatsapp_config')
      .select('access_token')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!config?.access_token) return reply('not_connected')

    let known: MetaAd[] = []
    try {
      const token = decrypt(config.access_token)
      const found = await getMetaAds(ids, token)
      known = found.ads
      if (counted.onlyOwn) return reply('hidden', known)
      if (known.length === 0) throw found.error

      const campaigns = new Map<string, Set<string>>()
      for (const ad of known) {
        campaigns.set(ad.accountId, (campaigns.get(ad.accountId) ?? new Set()).add(ad.campaign.id))
      }
      const [spends, zones] = await Promise.all([
        Promise.all(
          [...campaigns].map(([account, of]) =>
            getMetaAdSpend(account, [...of].sort(), { since: from, until: to }, token),
          ),
        ),
        Promise.all([...campaigns.keys()].map((account) => getMetaTimeZone(account, token))),
      ])
      const spent = spends.flat()
      // Meta's days are the ad account's days, so the leads are counted in the same.
      const zone = new Set(zones).size === 1 ? zones[0] : null
      if (zone && zone !== tz) {
        const again = await countLeads(zone)
        if (again.data) counted = again.data as AdLeads
      }
      if (new Set(spent.map((ad) => ad.currency)).size > 1) return reply('mixed', known)
      // An old ad Meta forgot does not matter while it brings nobody.
      const names = new Set(known.map((ad) => ad.id))
      return reply(counted.ads.some((ad) => ad.leads > 0 && !names.has(ad.id)) ? 'partial' : 'ok', known, spent)
    } catch (err) {
      console.error('[ads/report] Meta lookup failed:', err instanceof Error ? err.message : err)
      return reply(stateOf(err), known)
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
