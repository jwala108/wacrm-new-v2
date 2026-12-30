import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { hasDraft, type AgentDraft } from '@/lib/ai/agent-draft'
import { loadAiConfig, modelConfig } from '@/lib/ai/config'
import { buildKnowledgeBlock } from '@/lib/ai/sections'
import { effectiveHandoffMessage, effectiveInstructions } from '@/lib/ai/instructions'
import { readPlaygroundMessages } from '@/lib/ai/playground'
import { generateFreshReply } from '@/lib/ai/generate'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { recentCustomerText } from '@/lib/ai/query'
import { AiError } from '@/lib/ai/types'
import { logAiUsage } from '@/lib/ai/usage'
import { refuseUnpaid } from '@/lib/billing/stopped'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/playground  (agent+)
 *
 * Test-chat with the account's agent WITHOUT touching WhatsApp. Runs the
 * exact same path the auto-reply bot uses — knowledge-base retrieval +
 * `auto_reply` system prompt + the configured provider — so what you see
 * here is what a real customer would get. Reads the config even when the
 * master switch is off (requireActive:false) so you can try it before
 * going live. With a draft, the draft answers. Stateless: the client sends the running transcript each turn.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = await checkRateLimit(`ai-playground:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const messages = readPlaygroundMessages(body)
    if (!messages) {
      return NextResponse.json({ error: t('ai.messagesRequired') }, { status: 400 })
    }

    if (messages.length === 0) {
      return NextResponse.json(
        { error: t('ai.sendMessageToTest') },
        { status: 400 },
      )
    }

    const loaded = await loadAiConfig(supabaseAdmin(), accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/playground] loadAiConfig error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      })
    })
    if (!loaded) {
      return NextResponse.json(
        {
          error: t('ai.noAgentConfigured'),
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    const isDraft = await hasDraft(supabaseAdmin(), accountId)
    const { data: row } = isDraft
      ? await supabaseAdmin().from('ai_configs').select('draft').eq('account_id', accountId).single()
      : { data: null }
    const draft = row?.draft as AgentDraft | null
    const model = draft?.model && (await modelConfig(supabaseAdmin(), accountId, draft.model))
    const config = {
      ...loaded,
      ...(model ? { sold: undefined, ...model } : {}),
      ...(draft && 'prompt' in draft ? { systemPrompt: draft.prompt ?? null } : {}),
    }

    await refuseUnpaid(supabaseAdmin(), accountId, config)

    const knowledge = await buildKnowledgeBlock(
      supabase,
      accountId,
      config,
      recentCustomerText(messages),
      { draft: isDraft },
    )
    const systemPrompt = buildSystemPrompt({
      userPrompt: effectiveInstructions(config.systemPrompt),
      mode: 'auto_reply',
      knowledge: knowledge.text,
      chatStarted: messages.some((m) => m.role === 'assistant'),
    })

    const { text, handoff, silent, unanswered, usage } = await generateFreshReply({
      config,
      systemPrompt,
      messages,
    })
    await logAiUsage(supabaseAdmin(), {
      accountId,
      conversationId: null,
      mode: 'test_chat',
      config,
      usage,
    })
    const handsOver = handoff || (!text && !silent)
    return NextResponse.json({
      // At handover the customer gets the account's handover message.
      reply: handsOver ? effectiveHandoffMessage(config.handoffMessage) : text,
      handoff: handsOver,
      silent,
      unanswered,
      draft: isDraft,
    })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
