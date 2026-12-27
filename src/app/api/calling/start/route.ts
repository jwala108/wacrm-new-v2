// POST { contactId, saidYes } → { callId }: the AI calls this lead now.
// 409 { error, code } when a rule or the balance stops it.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { visibleLead } from '@/lib/calling/guard'
import { callLead } from '@/lib/calling/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { siteBaseUrl } from '@/lib/site-url'

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = await checkRateLimit(`ai-call:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const lead = await visibleLead(supabase, body?.contactId)
    if (!lead) return NextResponse.json({ error: getT('Api.calling')('no_lead') }, { status: 404 })
    const answer = await callLead(supabaseAdmin(), { accountId, contactId: lead.id, userId, saidYes: body.saidYes === true, baseUrl: siteBaseUrl(request) })
    return NextResponse.json(answer, { status: 'error' in answer ? 409 : 200 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
