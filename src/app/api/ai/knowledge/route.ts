import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadKnowledgeSections } from '@/lib/ai/sections'
import { MAX_SECTION_CONTENT, MAX_SECTION_TITLE } from '@/lib/ai/section-limits'
import { refreshSectionIndex } from '@/lib/ai/section-index'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { hasDraft, savesToDraft } from '@/lib/ai/agent-draft'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * GET /api/ai/knowledge — every section with its text, questions and
 * answers, as the draft has them (any member).
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [sections, has_draft] = await Promise.all([
      loadKnowledgeSections(supabase, accountId, { draft: true }),
      hasDraft(supabaseAdmin(), accountId),
    ])
    return NextResponse.json({ sections, has_draft })
  } catch (err) {
    console.error('[ai/knowledge GET] error:', err)
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/knowledge  (admin+) — add a service or product.
 *
 * Body: { title, content? }. The business section is not made here; it
 * comes into being when it is first saved (see [id]).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const title = typeof body?.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : ''
    const content = typeof body?.content === 'string' ? body.content.trim() : ''
    if (!title) {
      return NextResponse.json({ error: t('common.titleEmpty') }, { status: 400 })
    }
    if (title.length > MAX_SECTION_TITLE || content.length > MAX_SECTION_CONTENT) {
      return NextResponse.json(
        { error: t('ai.textTooLong', { max: title.length > MAX_SECTION_TITLE ? MAX_SECTION_TITLE : MAX_SECTION_CONTENT }) },
        { status: 400 },
      )
    }

    const live = !(await savesToDraft(supabaseAdmin(), accountId))
    const { data, error } = await supabase
      .from('ai_knowledge_documents')
      .insert({ account_id: accountId, created_by: userId, kind: 'service', title, content, live })
      .select('id')
      .single()
    if (error || !data) {
      console.error('[ai/knowledge POST] insert error:', error)
      return NextResponse.json({ error: t('ai.knowledge.saveDocFailed') }, { status: 500 })
    }
    if (content && live) await refreshSectionIndex(supabase, accountId, data.id)
    return NextResponse.json({ success: true, id: data.id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
