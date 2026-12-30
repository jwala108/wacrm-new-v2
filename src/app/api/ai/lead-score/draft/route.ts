import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { callProvider } from '@/lib/ai/generate'
import { MAX_RULE_TEXT } from '@/lib/ai/lead-score'
import { parseJsonObject } from '@/lib/ai/stage-analysis'
import { logAiUsage } from '@/lib/ai/usage'
import { AiError } from '@/lib/ai/types'
import { refuseUnpaid } from '@/lib/billing/stopped'
import { getT } from '@/lib/i18n/translate'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const t = getT('Api')
const MAX_WORDS = 2_000
const MAX_NEW = 10

const PROMPT = [
  'A business describes in its own words which leads are good or bad. Turn that into scoring rules for leads that write on WhatsApp.',
  'Each rule is one statement about what the customer said, short, in the language the business used, and checkable from the chat alone. Leave out anything a chat cannot show.',
  'Points: 5 for a small sign, 10 for a clear one, 20 or more only for a very strong one. A bad sign gets points below zero. When the business names a number, use that number. Set "zero" to true when the business says such a person is no lead at all.',
  'Answer with one JSON object and nothing else: {"rules": [{"text": "statement", "points": 10, "zero": false}]}',
].join('\n\n')

/** POST /api/ai/lead-score/draft  (admin+): own words to rules. Saves nothing. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lead-score-ai:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const words = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!words || words.length > MAX_WORDS) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    const config = await loadAiConfig(supabaseAdmin(), accountId, { requireActive: false })
    if (!config) return NextResponse.json({ error: t('ai.noAgentConfigured') }, { status: 400 })
    await refuseUnpaid(supabaseAdmin(), accountId, config)

    const { text, usage } = await callProvider({
      config,
      systemPrompt: PROMPT,
      messages: [{ role: 'user', content: words }],
      maxTokens: 2_000,
    })
    await logAiUsage(supabaseAdmin(), { accountId, conversationId: null, mode: 'lead_score', config, usage })
    const listed = parseJsonObject(text)?.rules
    const rules = (Array.isArray(listed) ? (listed as Record<string, unknown>[]) : [])
      .filter((r) => typeof r?.text === 'string' && r.text.trim() && Number.isFinite(r.points))
      .slice(0, MAX_NEW)
      .map((r) => ({
        text: (r.text as string).trim().slice(0, MAX_RULE_TEXT),
        points: Math.max(-100, Math.min(100, Math.round(r.points as number))),
        ...(r.zero === true && { zero: true }),
      }))
    if (rules.length === 0) {
      return NextResponse.json({ error: t('ai.leadScore.noRules') }, { status: 422 })
    }
    return NextResponse.json({ rules })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 502 })
    console.error('[ai/lead-score/draft] error:', err)
    return toErrorResponse(err)
  }
}
