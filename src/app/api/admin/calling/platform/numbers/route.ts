// PUT { phone, connectionId, agencyId | null } → 200: a new number, or another agency for one
// DELETE { phone } → 200

import { NextResponse } from 'next/server'

import { authorizePlatform } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'

const bad = () => NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })

export async function PUT(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const body = await request.json().catch(() => null)
    const phone = typeof body?.phone === 'string' ? body.phone.replace(/[\s-]/g, '') : ''
    const connection = typeof body?.connectionId === 'string' ? body.connectionId.trim() : ''
    if (!connection || !(body.agencyId === null || isUuid(body.agencyId))) return bad()
    const { data: old, error: failed } = await auth.db.from('call_numbers').select('agency_id').eq('phone', phone).maybeSingle()
    if (failed) throw failed
    const { error } = await auth.db.from('call_numbers').upsert({
      phone, connection_id: connection, agency_id: body.agencyId,
      // A client of the agency before must not go on calling from it.
      ...(old?.agency_id !== body.agencyId && { account_id: null }),
    })
    if (error?.code === '23514') return NextResponse.json({ error: getT('Api.calling')('badNumber') }, { status: 400 })
    if (error?.code === '23503') return bad()
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const body = await request.json().catch(() => null)
    if (typeof body?.phone !== 'string') return bad()
    const { error } = await auth.db.from('call_numbers').delete().eq('phone', body.phone)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
