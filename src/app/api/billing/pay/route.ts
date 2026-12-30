// POST { bill } → { url }: the page where a client of the platform's own agency
// pays a monthly AI bill. Other agencies take the money in their own way.
import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadBills, payPage } from '@/lib/billing/bills'
import { paymentsReady } from '@/lib/billing/razorpay'
import { isPlatformAgency } from '@/lib/calling/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { siteBaseUrl } from '@/lib/site-url'

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`pay-bill:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const id = (await request.json().catch(() => null))?.bill
    const db = supabaseAdmin()
    const [bills, { data: account, error }] = await Promise.all([loadBills(db, { accounts: [accountId] }), db.from('accounts').select('agency_id').eq('id', accountId).single()])
    if (error) throw error
    const bill = bills.find((b) => b.id === id && !b.paid_at)
    if (!bill || !paymentsReady() || !(await isPlatformAgency(db, account.agency_id))) {
      return NextResponse.json({ error: getT('Api.billing')('notPayable') }, { status: 409 })
    }
    return NextResponse.json({ url: await payPage(db, bill, `${siteBaseUrl(request)}/settings?tab=billing&paid=1`) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
