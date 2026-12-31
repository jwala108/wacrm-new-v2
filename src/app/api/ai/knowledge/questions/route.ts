import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { ensureBusinessSection } from '@/lib/ai/sections'
import { MAX_ANSWER, MAX_QUESTION } from '@/lib/ai/section-limits'
import { refreshSectionIndex } from '@/lib/ai/section-index'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { addDraftQuestion, savesToDraft } from '@/lib/ai/agent-draft'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/knowledge/questions  (admin+) — add a question with its
 * answer to a section.
 *
 * Body: { section_id, question, answer }; section_id may be `business`.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const question = typeof body?.question === 'string' ? body.question.trim() : ''
    const answer = typeof body?.answer === 'string' ? body.answer.trim() : ''
    const requested = typeof body?.section_id === 'string' ? body.section_id : ''
    if (!requested || !question || !answer) {
      return NextResponse.json({ error: t('ai.knowledge.questionAnswerRequired') }, { status: 400 })
    }
    if (question.length > MAX_QUESTION || answer.length > MAX_ANSWER) {
      return NextResponse.json(
        { error: t('ai.textTooLong', { max: question.length > MAX_QUESTION ? MAX_QUESTION : MAX_ANSWER }) },
        { status: 400 },
      )
    }

    const sectionId =
      requested === 'business' ? await ensureBusinessSection(supabase, accountId, userId) : requested
    if (await savesToDraft(supabaseAdmin(), accountId)) {
      const added = await addDraftQuestion(supabaseAdmin(), accountId, sectionId, question, answer)
      if (added === 'taken') return NextResponse.json({ error: t('ai.knowledge.questionExists') }, { status: 409 })
      if (added === 'no_section') return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
      return NextResponse.json({ success: true, id: added.id })
    }
    const { data, error } = await supabase
      .from('ai_knowledge_questions')
      .insert({ account_id: accountId, document_id: sectionId, question, answer })
      .select('id')
      .single()
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: t('ai.knowledge.questionExists') }, { status: 409 })
      }
      // 42501: the section is not in this account; 22P02: not an id.
      if (error.code === '42501' || error.code === '22P02') {
        return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
      }
      console.error('[ai/knowledge/questions POST] error:', error)
      return NextResponse.json({ error: t('ai.knowledge.saveQuestionFailed') }, { status: 500 })
    }
    await refreshSectionIndex(supabase, accountId, sectionId)
    return NextResponse.json({ success: true, id: data.id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
