// POST { agencyId, amount } → 200: what an agency paid the platform outside
// Razorpay goes on its balance. A minus takes back a mistake.

import { NextResponse } from 'next/server'

import { authorizePlatform } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { readRupees } from '@/lib/calling/calls'
import { getT } from '@/lib/i18n/translate'

export async function POST(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const body = await request.json().catch(() => null)
    const amount = readRupees(body?.amount, -500_000, 500_000)
    if (!amount || !isUuid(body.agencyId)) return NextResponse.json({ error: getT('Api.calling')('badAmount') }, { status: 400 })
    const { data, error } = await auth.db.rpc('add_call_money', { p_account: null, p_agency: body.agencyId, p_amount: amount, p_by: auth.userId })
    if (error) throw error
    return data ? NextResponse.json({ ok: true }) : NextResponse.json({ error: getT('Api.calling')('notThere') }, { status: 409 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
