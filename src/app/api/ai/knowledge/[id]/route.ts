import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { ensureBusinessSection } from '@/lib/ai/sections'
import { MAX_SECTION_CONTENT, MAX_SECTION_TITLE } from '@/lib/ai/section-limits'
import { refreshSectionIndex } from '@/lib/ai/section-index'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { draftChange, savesToDraft } from '@/lib/ai/agent-draft'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

/**
 * PATCH /api/ai/knowledge/[id]  (admin+)
 *
 * Body: any of { title, content, is_active }. The id `business` stands for
 * the account's business section and creates it when it does not exist yet.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-kb:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const isBusiness = id === 'business'
    const body = await request.json().catch(() => null)

    const update: Record<string, string | boolean> = {}
    if (typeof body?.content === 'string') update.content = body.content.trim()
    // The business section keeps its name and cannot be switched off.
    if (!isBusiness && typeof body?.title === 'string') {
      update.title = body.title.replace(/\s+/g, ' ').trim()
    }
    if (!isBusiness && typeof body?.is_active === 'boolean') update.is_active = body.is_active

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: t('ai.knowledge.nothingToUpdate') }, { status: 400 })
    }
    if (update.title === '') {
      return NextResponse.json({ error: t('common.titleEmpty') }, { status: 400 })
    }
    if (String(update.title ?? '').length > MAX_SECTION_TITLE) {
      return NextResponse.json({ error: t('ai.textTooLong', { max: MAX_SECTION_TITLE }) }, { status: 400 })
    }
    if (String(update.content ?? '').length > MAX_SECTION_CONTENT) {
      return NextResponse.json({ error: t('ai.textTooLong', { max: MAX_SECTION_CONTENT }) }, { status: 400 })
    }

    const sectionId = isBusiness ? await ensureBusinessSection(supabase, accountId, userId) : id
    if (await savesToDraft(supabaseAdmin(), accountId)) {
      const found = await draftChange(supabaseAdmin(), accountId, 'section', sectionId, update)
      return found
        ? NextResponse.json({ success: true, id: sectionId })
        : NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    }
    const { data: updated, error } = await supabase
      .from('ai_knowledge_documents')
      .update(update)
      .eq('account_id', accountId)
      .eq('id', sectionId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[ai/knowledge/[id] PATCH] error:', error)
      return NextResponse.json({ error: t('ai.knowledge.updateDocFailed') }, { status: 500 })
    }
    if (!updated) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })

    if ('content' in update || 'title' in update) {
      await refreshSectionIndex(supabase, accountId, sectionId)
    }
    return NextResponse.json({ success: true, id: sectionId })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/knowledge/[id]  (admin+) — a service with its questions,
 * answers and search index. The business section cannot be deleted.
 */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    if (await savesToDraft(supabaseAdmin(), accountId)) {
      const { data } = await supabase
        .from('ai_knowledge_documents').select('id').eq('account_id', accountId).eq('id', id).eq('kind', 'service').maybeSingle()
      if (data) await draftChange(supabaseAdmin(), accountId, 'section', id, 'delete')
      return NextResponse.json({ success: true })
    }
    const { error } = await supabase
      .from('ai_knowledge_documents')
      .delete()
      .eq('account_id', accountId)
      .eq('id', id)
      .eq('kind', 'service')
    if (error) {
      console.error('[ai/knowledge/[id] DELETE] error:', error)
      return NextResponse.json({ error: t('ai.knowledge.deleteDocFailed') }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
