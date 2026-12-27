import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { activeMetaEvent, isStageMode, loadStagesWithRules } from '@/lib/ai/stage-rules'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
const MAX_RULE = 4_000
const MAX_SENT_TEXT = 1_000
/** Shorter words would be found in almost every message. As in migration 195. */
const MIN_SENT_WORDS = 4
const RECENT_CHANGES = 10
const PENDING_SHOWN = 100

const SUGGESTION_COLUMNS =
  'id, contact_id, conversation_id, stage_id, previous_stage_id, quotes, status, created_at, resolved_at, contact:contacts(name, phone)'

/**
 * GET /api/ai/lead-stages  (any member)
 *
 * The account's own stages with the rule for each, the leads waiting for a
 * yes or no, and what the agent changed lately. Stages, their colours and
 * their Meta events are read from Settings, "Lead stages & Meta".
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [stages, pending, recent] = await Promise.all([
      loadStagesWithRules(supabase, accountId),
      supabase
        .from('ai_stage_suggestions')
        .select(SUGGESTION_COLUMNS)
        .eq('account_id', accountId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(PENDING_SHOWN),
      supabase
        .from('ai_stage_suggestions')
        .select(SUGGESTION_COLUMNS)
        .eq('account_id', accountId)
        .in('status', ['applied', 'accepted', 'undone'])
        .order('resolved_at', { ascending: false })
        .limit(RECENT_CHANGES),
    ])
    if (pending.error) throw pending.error
    if (recent.error) throw recent.error
    return NextResponse.json({
      stages: stages.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        meta_event: activeMetaEvent(s),
        is_default: s.is_default,
        mode: s.mode,
        rule: s.rule,
        sent_text: s.sent_text,
      })),
      pending: pending.data ?? [],
      recent: recent.data ?? [],
    })
  } catch (err) {
    console.error('[ai/lead-stages GET] error:', err)
    return toErrorResponse(err)
  }
}

/**
 * PUT /api/ai/lead-stages  (admin+)
 *
 * Save who marks one stage and when. Body: { stage_id, mode, rule, sent_text? }. The
 * stage itself is never changed here.
 */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-stage-rules:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const stageId = typeof body?.stage_id === 'string' ? body.stage_id : ''
    const rule = typeof body?.rule === 'string' ? body.rule.trim() : ''
    // Only an automatic stage can be marked by a message of ours.
    const sentText = body?.mode === 'automatic' && typeof body.sent_text === 'string' ? body.sent_text.trim() : ''
    if (!stageId || !isStageMode(body?.mode)) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    if (body.mode !== 'manual' && !rule && !sentText) {
      return NextResponse.json({ error: t('ai.stages.ruleRequired') }, { status: 400 })
    }
    if (sentText.length > MAX_SENT_TEXT) {
      return NextResponse.json({ error: t('ai.textTooLong', { max: MAX_SENT_TEXT }) }, { status: 400 })
    }
    const words = sentText.split('\n').map((line: string) => line.trim().replace(/^https?:\/\/(www\.)?/i, ''))
    if (sentText && words.some((line: string) => line && line.length < MIN_SENT_WORDS)) {
      return NextResponse.json({ error: t('ai.stages.sentTooShort') }, { status: 400 })
    }
    if (rule.length > MAX_RULE) {
      return NextResponse.json({ error: t('ai.textTooLong', { max: MAX_RULE }) }, { status: 400 })
    }

    const stage = (await loadStagesWithRules(supabase, accountId)).find((s) => s.id === stageId)
    if (!stage) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    if (stage.is_default) {
      return NextResponse.json({ error: t('ai.stages.defaultStage') }, { status: 400 })
    }

    const { error } = await supabase.from('ai_stage_rules').upsert(
      {
        lead_stage_id: stageId,
        account_id: accountId,
        mode: body.mode,
        rule,
        sent_text: sentText,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'lead_stage_id' },
    )
    if (error) {
      console.error('[ai/lead-stages PUT] error:', error)
      return NextResponse.json({ error: t('ai.stages.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
