import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { campaignsByAccount, metaToken, stateOf } from '@/lib/ads/access'
import { buildForms, type FormReport, type FormResults } from '@/lib/ads/form-report'
import { getMetaAds, getMetaAdSpend } from '@/lib/ads/meta-ads'
import type { SpendState } from '@/lib/ads/report'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** What each lead form brought, and what its ads cost. Without Meta the leads still come. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    await requireFeature({ supabase, accountId }, 'ad_reports')
    const limit = await checkRateLimit(`ad-report:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)

    const params = new URL(request.url).searchParams
    const from = params.get('from') ?? ''
    const to = params.get('to') ?? ''
    const { data, error } = await supabase.rpc('form_results', { p_from: from, p_to: to, p_tz: params.get('tz') ?? 'UTC' })
    if (error) {
      console.error('[ads/forms] form_results failed:', error.message)
      return NextResponse.json({ error: 'Could not load the report' }, { status: error.code?.startsWith('22') ? 400 : 500 })
    }
    const results = data as FormResults
    const reply = (spend: SpendState, spent: Map<string, number> | null = null, currency: string | null = null) =>
      NextResponse.json({ qualified_stage: results.qualified_stage, spend, currency, forms: buildForms(results, spent) } satisfies FormReport)

    // Spend is for the whole account, so it says nothing next to a part of the leads.
    if (results.only_own) return reply('hidden')
    const ads = results.forms.flatMap((form) => form.ads)
    const ids = [...new Set(ads.map((ad) => ad.id))].filter((id) => /^\d+$/.test(id))
    if (!ids.length) return reply('ok', new Map())
    try {
      const token = await metaToken(supabaseAdmin(), accountId)
      if (!token) return reply('not_connected')
      const { ads: known, error: refused } = await getMetaAds(ids, token)
      if (!known.length) throw refused
      const rows = (await Promise.all(campaignsByAccount(known).map(([account, of]) => getMetaAdSpend(account, of, { since: from, until: to }, token))))
        .flatMap((found) => found.ads).filter((ad) => ids.includes(ad.id))
      if (new Set(rows.map((ad) => ad.currency)).size > 1) return reply('mixed')
      const names = new Set(known.map((ad) => ad.id))
      const partial = ads.some((ad) => ad.leads > 0 && !names.has(ad.id))
      return reply(partial ? 'partial' : 'ok', new Map(rows.map((ad) => [ad.id, ad.spend])), rows[0]?.currency ?? null)
    } catch (err) {
      console.error('[ads/forms] Meta lookup failed:', err instanceof Error ? err.message : err)
      return reply(stateOf(err))
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
