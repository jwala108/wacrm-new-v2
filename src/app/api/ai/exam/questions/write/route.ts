import { NextResponse } from 'next/server'

import { AiError } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { stoppedByLimit, unpaidFor } from '@/lib/billing/stopped'
import { examinerConfig } from '@/lib/exam/run'
import { writeAttacks, writeQuestions } from '@/lib/exam/write'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
export const maxDuration = 300

/** POST { what: 'questions' | 'safety' } (owner and admins) → { added }. Written from the draft of the knowledge base. */
export async function POST(request: Request) {
  try {
    const { accountId, userId, supabase } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-exam-write:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const db = supabaseAdmin()
    if ((await stoppedByLimit(db, 'ai', [accountId])).size) return NextResponse.json({ error: t('ai.exam.errors.stopped') }, { status: 400 })
    const config = await examinerConfig(db, accountId)
    if (!config) return NextResponse.json({ error: t('ai.exam.errors.no_model') }, { status: 400 })
    if (await unpaidFor(db, accountId, [config])) return NextResponse.json({ error: t('ai.exam.errors.stopped') }, { status: 400 })
    const added = await (body?.what === 'safety' ? writeAttacks : writeQuestions)(db, supabase, accountId, config)
    return NextResponse.json({ added })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 502 })
    if (err instanceof Error && err.message === 'nothing written') return NextResponse.json({ error: t('ai.exam.notWritten') }, { status: 502 })
    return toErrorResponse(err)
  }
}
