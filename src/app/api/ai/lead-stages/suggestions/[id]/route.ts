import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { dispatchLeadStageEvent } from '@/lib/capi/dispatch'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }
type Action = 'accept' | 'ignore' | 'undo'

interface Suggestion {
  id: string
  contact_id: string
  stage_id: string
  previous_stage_id: string | null
  status: string
}

/**
 * POST /api/ai/lead-stages/suggestions/[id]  (agent+)
 *
 * Body: { action }
 *   accept  move the lead to the suggested stage (tells Meta when the
 *           stage has an event, exactly like moving it by hand)
 *   ignore  keep the lead where it is
 *   undo    take a change back; an event Meta already has stays there
 *
 * The lead is only moved while it still stands where the agent saw it.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = await checkRateLimit(`ai-stage-suggestion:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const action = body?.action as Action
    if (action !== 'accept' && action !== 'ignore' && action !== 'undo') {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    // RLS on this read is what keeps another account's rows out of reach.
    const { data, error: readError } = await supabase
      .from('ai_stage_suggestions')
      .select('id, contact_id, stage_id, previous_stage_id, status')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (readError || !data) {
      return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
    }
    const suggestion = data as Suggestion
    const from = action === 'undo' ? ['applied', 'accepted'] : ['pending']
    if (!from.includes(suggestion.status)) {
      return NextResponse.json({ error: t('ai.stages.alreadyDone') }, { status: 409 })
    }

    const admin = supabaseAdmin()
    // Claim the row first, so two people pressing at once act only once.
    const nextStatus = { accept: 'accepted', ignore: 'ignored', undo: 'undone' }[action]
    const { data: claimed, error: claimError } = await admin
      .from('ai_stage_suggestions')
      .update({ status: nextStatus, resolved_at: new Date().toISOString(), resolved_by: userId })
      .eq('id', suggestion.id)
      .eq('account_id', accountId)
      .eq('status', suggestion.status)
      .select('id')
    if (claimError) throw claimError
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: t('ai.stages.alreadyDone') }, { status: 409 })
    }
    if (action === 'ignore') return NextResponse.json({ success: true })

    const target = action === 'accept' ? suggestion.stage_id : suggestion.previous_stage_id
    const expected = action === 'accept' ? suggestion.previous_stage_id : suggestion.stage_id

    let moved = false
    if (target) {
      // The person's own client, so the history names who did it.
      const move = supabase
        .from('contacts')
        .update({ lead_stage_id: target })
        .eq('id', suggestion.contact_id)
        .eq('account_id', accountId)
      const { data: rows, error: moveError } = await (
        expected ? move.eq('lead_stage_id', expected) : move.is('lead_stage_id', null)
      ).select('id')
      if (moveError) console.error('[ai/lead-stages suggestion] move error:', moveError)
      moved = !moveError && (rows?.length ?? 0) > 0
    }

    if (!moved) {
      // Somebody moved the lead in the meantime: their choice stands. A
      // suggestion about the old situation is closed; a change that could
      // not be taken back keeps its place in the list.
      await admin
        .from('ai_stage_suggestions')
        .update(action === 'accept' ? { status: 'replaced' } : { status: suggestion.status })
        .eq('id', suggestion.id)
        .eq('account_id', accountId)
      return NextResponse.json({ error: t('ai.stages.leadMoved') }, { status: 409 })
    }

    if (action === 'accept') {
      after(async () => {
        try {
          await dispatchLeadStageEvent({
            db: supabaseAdmin(),
            accountId,
            contactId: suggestion.contact_id,
            stageId: suggestion.stage_id,
            previousStageId: suggestion.previous_stage_id,
          })
        } catch (error) {
          console.error('[capi] dispatch crashed:', error)
        }
      })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
