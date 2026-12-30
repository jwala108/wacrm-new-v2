import { NextResponse } from 'next/server'

import { addDraftQuestion, draftAgent, draftChange, type AgentDraft } from '@/lib/ai/agent-draft'
import { effectiveInstructions } from '@/lib/ai/instructions'
import { MAX_ANSWER, MAX_QUESTION, MAX_SECTION_CONTENT } from '@/lib/ai/section-limits'
import { loadKnowledgeSections } from '@/lib/ai/sections'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
const MAX_INSTRUCTIONS = 40_000
const bad = (error: string) => NextResponse.json({ error }, { status: 400 })

/**
 * Into the draft, for a wrong answer (owner and admins). Body, one of:
 *   { text, section_id }            a sentence at the end of a section
 *   { text, section_id, question }  a question with its answer
 *   { text }                        a rule at the end of "How it talks"
 *   { model: { id } | { name } }    this model answers customers
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-exam-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const db = supabaseAdmin()

    if (body?.model) {
      const { id, name } = body.model as { id?: unknown; name?: unknown }
      const { data } = await db.rpc('ai_models_for', { p_account: accountId })
      const model = typeof id === 'string' && (data as { id: string }[] | null)?.some((m) => m.id === id)
        ? { id }
        : typeof name === 'string' && name.trim() && name.length <= 200 ? { name: name.trim() } : null
      if (!model) return bad(t('ai.modelNotOffered'))
      await draftAgent(db, accountId, { model })
      return NextResponse.json({ success: true })
    }

    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text) return bad(t('common.invalidRequestBody'))
    if (typeof body.section_id !== 'string') {
      const { data, error } = await db.from('ai_configs').select('system_prompt, draft').eq('account_id', accountId).single()
      if (error) throw error
      const draft = data.draft as AgentDraft | null
      const prompt = `${effectiveInstructions(draft && 'prompt' in draft ? draft.prompt : data.system_prompt)}\n- ${text}`
      if (prompt.length > MAX_INSTRUCTIONS) return bad(t('ai.textTooLong', { max: MAX_INSTRUCTIONS }))
      await draftAgent(db, accountId, { prompt })
      return NextResponse.json({ success: true })
    }

    const section = (await loadKnowledgeSections(db, accountId, { draft: true })).find((s) => s.id === body.section_id)
    if (!section) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    const question = typeof body.question === 'string' ? body.question.trim() : ''
    if (question) {
      if (question.length > MAX_QUESTION || text.length > MAX_ANSWER) return bad(t('ai.textTooLong', { max: text.length > MAX_ANSWER ? MAX_ANSWER : MAX_QUESTION }))
      const added = await addDraftQuestion(db, accountId, section.id, question, text)
      if (typeof added === 'string') return NextResponse.json({ error: t('ai.knowledge.questionExists') }, { status: 409 })
      return NextResponse.json({ success: true })
    }
    const content = [section.content.trim(), text].filter(Boolean).join('\n')
    if (content.length > MAX_SECTION_CONTENT) return bad(t('ai.textTooLong', { max: MAX_SECTION_CONTENT }))
    await draftChange(db, accountId, 'section', section.id, { content })
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
