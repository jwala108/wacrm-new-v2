import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { readQuestion } from '@/lib/exam/read'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { isUuid } from '@/lib/api/v1/pagination'

const t = getT('Api')

/** PUT QuestionInput (owner and admins). Edited by hand, it is not written over any more. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-exam-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await params
    const question = readQuestion(await request.json().catch(() => null))
    if (!isUuid(id) || !question) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    const db = supabaseAdmin()
    if (question.document_id) {
      const { data } = await db.from('ai_knowledge_documents').select('id').eq('account_id', accountId).eq('id', question.document_id).maybeSingle()
      if (!data) question.document_id = null
    }
    const { data, error } = await db
      .from('exam_questions').update({ ...question, by_hand: true }).eq('account_id', accountId).eq('id', id).select('id').maybeSingle()
    if (error?.code === '23505') return NextResponse.json({ error: t('ai.exam.questionExists') }, { status: 409 })
    if (error) throw error
    if (!data) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
