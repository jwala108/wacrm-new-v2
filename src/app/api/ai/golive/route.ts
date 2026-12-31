// The draft of the agent (owner and admins), see src/lib/ai/agent-draft.ts.
// GET → GoLive. POST → customers get it. DELETE → thrown away.
import { NextResponse } from 'next/server'

import { publishDraft } from '@/lib/ai/agent-draft'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { goLive } from '@/lib/exam/golive'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
export const maxDuration = 300

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    return NextResponse.json(await goLive(supabaseAdmin(), accountId))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-golive:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const state = await goLive(supabaseAdmin(), accountId)
    if (!state.can) return NextResponse.json({ error: t('ai.exam.notPassed') }, { status: 409 })
    await publishDraft(supabaseAdmin(), accountId)
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const { error } = await supabaseAdmin().rpc('discard_ai_draft', { p_account: accountId })
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
