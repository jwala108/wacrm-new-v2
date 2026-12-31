import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { readPlaygroundMessages } from '@/lib/ai/playground'
import { analyzeChat, secondCheck } from '@/lib/ai/stage-analysis'
import { canMove, loadStagesWithRules } from '@/lib/ai/stage-rules'
import { AiError } from '@/lib/ai/types'
import { logAiUsage } from '@/lib/ai/usage'
import { refuseUnpaid } from '@/lib/billing/stopped'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/playground/understand  (agent+)
 *
 * What the agent understood from a test chat: why the customer came, what
 * they want, and how far each lead stage rule is met. Uses the same check
 * a real chat gets, for a lead that has just come in, but changes nothing.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = await checkRateLimit(`ai-understand:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const messages = readPlaygroundMessages(await request.json().catch(() => null))
    if (!messages || messages.length === 0) {
      return NextResponse.json({ error: t('ai.messagesRequired') }, { status: 400 })
    }

    const config = await loadAiConfig(supabaseAdmin(), accountId, { requireActive: false })
    if (!config) {
      return NextResponse.json(
        { error: t('ai.noAgentConfigured'), code: 'ai_not_configured' },
        { status: 400 },
      )
    }
    await refuseUnpaid(supabaseAdmin(), accountId, config)

    const stages = await loadStagesWithRules(supabase, accountId)
    const start = stages.find((s) => s.is_default) ?? null
    const candidates = stages.filter((s) => canMove(start, s))
    const analysis = await analyzeChat({ config, messages, stages: candidates, current: start })

    const decided = candidates.find((s) => s.id === analysis.decision?.stageId)
    const second = decided ? await secondCheck({ config, messages, stage: decided }) : null
    for (const usage of [analysis.usage, second?.usage ?? null]) {
      await logAiUsage(supabaseAdmin(), {
        accountId,
        conversationId: null,
        mode: 'test_chat',
        config,
        usage,
      })
    }

    return NextResponse.json({
      came_for: analysis.cameFor,
      wants: analysis.wants,
      has_rules: candidates.length > 0,
      stages: analysis.checks
        .map((check) => {
          const stage = candidates.find((s) => s.id === check.stageId)!
          return { id: stage.id, name: stage.name, mode: stage.mode, conditions: check.conditions }
        })
        .filter((s) => s.conditions.length > 0),
      decided_stage_id: decided?.id ?? null,
      second_check_agreed: second?.agrees ?? null,
    })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
