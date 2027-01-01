// PUT { phone, accountId | null } → 200: which client of the agency calls from this number.

import { NextResponse } from 'next/server'

import { authorizeAgency } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, 'calling')
    if (auth instanceof Response) return auth
    const { db, agency } = auth
    const body = await request.json().catch(() => null)
    if (typeof body?.phone !== 'string' || (body.accountId !== null && !isUuid(body.accountId))) {
      return NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    }
    if (body.accountId) {
      const { data, error } = await db.from('accounts').select('id').eq('id', body.accountId).eq('agency_id', agency.id).maybeSingle()
      if (error) throw error
      if (!data) return NextResponse.json({ error: getT('Api.admin')('clientNotFound') }, { status: 404 })
    }
    const { data, error } = await db.from('call_numbers').update({ account_id: body.accountId }).eq('phone', body.phone).eq('agency_id', agency.id).select('phone')
    if (error?.code === '23505') return NextResponse.json({ error: getT('Api.calling')('hasNumber') }, { status: 409 })
    if (error) throw error
    return data.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: getT('Api.calling')('noNumberHere') }, { status: 404 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
