import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { adIds, campaignsByAccount, metaToken, stateOf } from '@/lib/ads/access'
import { addPeople, getMetaAds, getMetaPeople, PEOPLE_BY, type PeopleBy } from '@/lib/ads/meta-ads'
import type { AdLeads } from '@/lib/ads/report'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Age, gender, device or time of day of the people behind the ad report, or behind one ad of it. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    await requireFeature({ supabase, accountId }, 'ads')
    const limit = await checkRateLimit(`ad-report:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)

    const params = new URL(request.url).searchParams
    const by = params.get('by') as PeopleBy
    if (!PEOPLE_BY.includes(by)) return NextResponse.json({ error: 'by must be age, gender, device or time' }, { status: 400 })
    const from = params.get('from') ?? ''
    const to = params.get('to') ?? ''
    const { data, error } = await supabase.rpc('ad_leads', { p_from: from, p_to: to, p_tz: params.get('tz') ?? 'UTC' })
    if (error) return NextResponse.json({ error: 'Could not load the report' }, { status: error.code?.startsWith('22') ? 400 : 500 })
    const counted = data as AdLeads
    if (counted.onlyOwn) return NextResponse.json({ error: 'hidden' }, { status: 403 })

    try {
      const token = await metaToken(supabaseAdmin(), accountId)
      if (!token) return NextResponse.json({ state: 'not_connected', rows: [] })
      const ids = adIds(counted)
      if (!ids.length) return NextResponse.json({ state: 'ok', rows: [] })
      const { ads, error: refused } = await getMetaAds(ids, token)
      if (!ads.length) throw refused
      // Only campaigns of this account are asked for, so another account's ad id finds nothing.
      const adId = params.get('ad') ?? undefined
      const rows = await Promise.all(
        campaignsByAccount(ads).map(([account, of]) => getMetaPeople(account, of, { since: from, until: to }, token, by, adId)),
      )
      return NextResponse.json({ state: 'ok', rows: addPeople(rows.flat()) })
    } catch (err) {
      console.error('[ads/people] Meta lookup failed:', err instanceof Error ? err.message : err)
      return NextResponse.json({ state: stateOf(err), rows: [] })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
