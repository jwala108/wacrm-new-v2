import { NextResponse } from 'next/server'

import { metaToken } from '@/lib/ads/access'
import { getMetaAds } from '@/lib/ads/meta-ads'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The names of the campaign and the ad behind a lead, as Meta knows them now. Null when it does not say. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
    // Both reads go by what this person may see.
    const [{ data: click }, { data: form }] = await Promise.all([
      supabase.from('ad_clicks').select('at:clicked_at, ad:referral->>source_id').eq('contact_id', id)
        .order('clicked_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('form_leads').select('at:lead_at, ad:ad_id').eq('contact_id', id).not('ad_id', 'is', null)
        .order('lead_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    const newest = [click, form].filter((r) => r && /^\d+$/.test(String(r.ad)))
      .sort((a, b) => Date.parse(String(b!.at)) - Date.parse(String(a!.at)))[0]
    const token = newest && (await metaToken(supabaseAdmin(), accountId))
    const ad = token ? (await getMetaAds([String(newest.ad)], token)).ads[0] : undefined
    return NextResponse.json({ campaign: ad?.campaign.name ?? null, ad: ad?.name ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
