// POST { accountId, amount } → 200: what a client paid its agency goes on the
// client's balance. A minus takes back a mistake.

import { NextResponse } from 'next/server'

import { authorizeAgency } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { readRupees } from '@/lib/calling/calls'
import { getT } from '@/lib/i18n/translate'

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency()
    if (auth instanceof Response) return auth
    const { db, agency, userId } = auth
    const body = await request.json().catch(() => null)
    const amount = readRupees(body?.amount, -500_000, 500_000)
    if (!amount) return NextResponse.json({ error: getT('Api.calling')('badAmount') }, { status: 400 })
    const { data: client, error } = isUuid(body.accountId)
      ? await db.from('accounts').select('id').eq('id', body.accountId).eq('agency_id', agency.id).maybeSingle()
      : { data: null, error: null }
    if (error) throw error
    if (!client) return NextResponse.json({ error: getT('Api.admin')('clientNotFound') }, { status: 404 })
    const { data, error: failed } = await db.rpc('add_call_money', { p_account: client.id, p_agency: null, p_amount: amount, p_by: userId })
    if (failed) throw failed
    return data ? NextResponse.json({ ok: true }) : NextResponse.json({ error: getT('Api.calling')('notThere') }, { status: 409 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
