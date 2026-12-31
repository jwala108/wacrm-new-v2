import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { MAX_OWN } from '@/lib/lab/types'
import { addCustomer, CustomerError, readCustomerInput } from '@/lib/lab/write'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')

/** POST CustomerInput (owner and admins): one of the account's own. */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lab-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const customer = readCustomerInput(await request.json().catch(() => null))
    if (!customer) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    await addCustomer(supabaseAdmin(), accountId, customer)
    return NextResponse.json({ success: true })
  } catch (err) {
    if (err instanceof CustomerError) return NextResponse.json({ error: t(`ai.lab.${err.code}`, { max: MAX_OWN }) }, { status: 400 })
    return toErrorResponse(err)
  }
}
