import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MAX_ANSWER, MAX_QUESTION } from '@/lib/ai/section-limits'
import { refreshSectionIndex } from '@/lib/ai/section-index'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { draftChange, questionTaken, savesToDraft } from '@/lib/ai/agent-draft'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

/**
 * PATCH /api/ai/knowledge/questions/[id]  (admin+) — answer a question, or
 * change a question or answer later. Body: any of { question, answer }.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const update: Record<string, string> = { updated_at: new Date().toISOString() }
    for (const [field, max] of [
      ['question', MAX_QUESTION],
      ['answer', MAX_ANSWER],
    ] as const) {
      if (typeof body?.[field] !== 'string') continue
      const text = body[field].trim()
      if (!text) {
        return NextResponse.json({ error: t('ai.knowledge.questionAnswerRequired') }, { status: 400 })
      }
      if (text.length > max) {
        return NextResponse.json({ error: t('ai.textTooLong', { max }) }, { status: 400 })
      }
      update[field] = text
    }
    if (!update.question && !update.answer) {
      return NextResponse.json({ error: t('ai.knowledge.nothingToUpdate') }, { status: 400 })
    }

    if (await savesToDraft(supabaseAdmin(), accountId)) {
      const { updated_at: _at, ...change } = update
      const { data: row } = await supabase
        .from('ai_knowledge_questions').select('document_id').eq('account_id', accountId).eq('id', id).maybeSingle()
      if (!row) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
      if (change.question && (await questionTaken(supabase, accountId, row.document_id, change.question, id))) {
        return NextResponse.json({ error: t('ai.knowledge.questionExists') }, { status: 409 })
      }
      await draftChange(supabaseAdmin(), accountId, 'question', id, change)
      return NextResponse.json({ success: true })
    }
    const { data, error } = await supabase
      .from('ai_knowledge_questions')
      .update(update)
      .eq('account_id', accountId)
      .eq('id', id)
      .select('document_id')
      .maybeSingle()
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: t('ai.knowledge.questionExists') }, { status: 409 })
      }
      console.error('[ai/knowledge/questions PATCH] error:', error)
      return NextResponse.json({ error: t('ai.knowledge.saveQuestionFailed') }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    await refreshSectionIndex(supabase, accountId, data.document_id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/ai/knowledge/questions/[id]  (admin+) */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    if (await savesToDraft(supabaseAdmin(), accountId)) {
      await draftChange(supabaseAdmin(), accountId, 'question', id, 'delete')
      return NextResponse.json({ success: true })
    }
    const { data, error } = await supabase
      .from('ai_knowledge_questions')
      .delete()
      .eq('account_id', accountId)
      .eq('id', id)
      .select('document_id')
      .maybeSingle()
    if (error) {
      console.error('[ai/knowledge/questions DELETE] error:', error)
      return NextResponse.json({ error: t('ai.knowledge.saveQuestionFailed') }, { status: 500 })
    }
    if (data) await refreshSectionIndex(supabase, accountId, data.document_id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
