import { after, NextResponse } from 'next/server'

import { featureOn } from '@/lib/features/server'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { dispatchFirstStage } from '@/lib/capi/dispatch'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { googleLead } from '@/lib/ads/google-lead'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

/**
 * A lead of a form inside a Google ad. Google calls this for each lead and
 * tries again when the answer is not 200.
 * Spec: https://developers.google.com/google-ads/webhook/docs/implementation
 */
export async function POST(request: Request) {
  const limit = await checkRateLimit(`google-lead:${getClientIp(request)}`, { limit: 300, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  let body: Record<string, unknown>
  try {
    body = JSON.parse((await readCappedBody(request, 100_000)) ?? '') as Record<string, unknown>
  } catch {
    return NextResponse.json({ message: 'Not JSON' }, { status: 400 })
  }
  const key = body?.google_key
  if (typeof key !== 'string' || key.length < 20) return NextResponse.json({ message: 'Wrong key' }, { status: 403 })
  const db = supabaseAdmin()
  const { data: account, error: lookup } = await db
    .from('google_ads_config').select('account_id, link_phone, accounts!inner(disabled_at)')
    .eq('leads_key', key).is('accounts.disabled_at', null).maybeSingle()
  if (lookup) return NextResponse.json({ message: 'Try again' }, { status: 500 })
  if (!account) return NextResponse.json({ message: 'Wrong key' }, { status: 403 })

  if (!(await featureOn(db, account.account_id, 'google_ads'))) return NextResponse.json({ message: 'Switched off' }, { status: 403 })

  // "Send test data" in Google Ads: the answer is the proof, nobody to add.
  if (body.is_test === true) return NextResponse.json({})
  const lead = googleLead(body, account.link_phone)
  if (!lead) return NextResponse.json({ message: 'No lead' }, { status: 400 })

  const { data: added, error } = await db.rpc('add_form_lead', {
    p_account_id: account.account_id, p_user_id: await resolveAuditUserId(db, account.account_id), p_lead: lead, p_quiet: false,
  })
  if (error) {
    console.error('[google-lead] saving failed:', error.message)
    return NextResponse.json({ message: 'Try again' }, { status: 500 })
  }
  if (added) {
    after(() => dispatchFirstStage(db, account.account_id, added.contact_id)
      .catch((err) => console.error('[google-lead] event:', err)))
  }
  return NextResponse.json({})
}
