import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { readQuestion } from '@/lib/exam/read'
import { MAX_QUESTIONS } from '@/lib/exam/types'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')

/**
 * POST { questions: QuestionInput[] } (owner and admins): one written by
 * hand, or many from a file. Those that are there already are left out.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-exam-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const raw: unknown[] = Array.isArray(body?.questions) ? body.questions : []
    const questions = raw.map(readQuestion)
    const wrong = questions.findIndex((q) => !q)
    if (raw.length === 0 || wrong >= 0) return NextResponse.json({ error: t('ai.exam.questionWrong', { line: Math.max(wrong, 0) + 1 }) }, { status: 400 })

    const db = supabaseAdmin()
    const { count, error } = await db.from('exam_questions').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if (error) throw error
    if ((count ?? 0) + raw.length > MAX_QUESTIONS) return NextResponse.json({ error: t('ai.exam.tooMany', { max: MAX_QUESTIONS }) }, { status: 400 })
    const { data: added, error: failed } = await db.rpc('add_exam_questions', { p_account: accountId, p_questions: questions.map((q) => ({ ...q, by_hand: true })) })
    if (failed) throw failed
    if (added === 0) return NextResponse.json({ error: t('ai.exam.questionExists') }, { status: 409 })
    return NextResponse.json({ added })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH { ids, is_on } : many at once. DELETE { ids }. */
export async function PATCH(request: Request) {
  return change(request, (body) => (typeof body.is_on === 'boolean' ? { is_on: body.is_on } : null))
}
export async function DELETE(request: Request) {
  return change(request, () => 'delete')
}

async function change(request: Request, what: (body: Record<string, unknown>) => { is_on: boolean } | 'delete' | null) {
  try {
    const { accountId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const ids = Array.isArray(body?.ids) ? (body.ids as unknown[]).filter((id): id is string => typeof id === 'string') : []
    const to = body && what(body)
    if (!to || ids.length === 0 || ids.length > MAX_QUESTIONS) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    const table = supabaseAdmin().from('exam_questions')
    // shortcut: 300 ids in the address of the request; more needs a function.
    const { error } = await (to === 'delete' ? table.delete() : table.update(to)).eq('account_id', accountId).in('id', ids)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
