// One test customer (owner and admins).
// PUT CustomerInput: changed by hand, it is not written over any more
// PATCH { is_on }
// DELETE: only one of the account's own
import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { readCustomerInput } from '@/lib/lab/write'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
type Params = { params: Promise<{ id: string }> }

async function change(params: Params['params'], to: Record<string, unknown> | 'delete' | null) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lab-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await params
    if (!to || !isUuid(id)) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    const table = supabaseAdmin().from('lab_customers')
    const { data, error } = await (to === 'delete' ? table.delete().is('kind', null) : table.update(to)).eq('account_id', accountId).eq('id', id).select('id').maybeSingle()
    if (error) throw error
    return data ? NextResponse.json({ success: true }) : NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request, { params }: Params) {
  const customer = readCustomerInput(await request.json().catch(() => null))
  return change(params, customer && { ...customer, by_hand: true })
}
export async function PATCH(request: Request, { params }: Params) {
  const body = await request.json().catch(() => null)
  return change(params, typeof body?.is_on === 'boolean' ? { is_on: body.is_on } : null)
}
export async function DELETE(_: Request, { params }: Params) {
  return change(params, 'delete')
}
