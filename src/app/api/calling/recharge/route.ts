// POST { amount } → { url }: the page where a client of the platform's own
// agency fills its balance.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { paymentsReady } from '@/lib/billing/razorpay'
import { readRecharge } from '@/lib/calling/calls'
import { isPlatformAgency, openRecharge } from '@/lib/calling/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { siteBaseUrl } from '@/lib/site-url'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`recharge:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const amount = readRecharge((await request.json().catch(() => null))?.amount)
    if (!amount) return NextResponse.json({ error: getT('Api.calling')('badAmount') }, { status: 400 })
    const db = supabaseAdmin()
    const { data: account, error } = await db.from('accounts').select('agency_id').eq('id', accountId).single()
    if (error) throw error
    if (!paymentsReady() || !(await isPlatformAgency(db, account.agency_id))) {
      return NextResponse.json({ error: getT('Api.calling')('askAgency') }, { status: 409 })
    }
    return NextResponse.json({ url: await openRecharge(db, { accountId, amount, userId, backUrl: `${siteBaseUrl(request)}/agents/calling?paid=1` }) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
