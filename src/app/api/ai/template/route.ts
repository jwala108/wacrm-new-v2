import { NextResponse, after } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { callProvider } from '@/lib/ai/generate'
import { AiError } from '@/lib/ai/types'
import { refuseUnpaid } from '@/lib/billing/stopped'
import { logAiUsage } from '@/lib/ai/usage'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { TEMPLATE_LIMITS } from '@/lib/whatsapp/template-validators'

const t = getT('Api')
const tBlank = getT('Settings.templates.blank')

const TONES = {
  friendly: 'warm and friendly, like a helpful person',
  formal: 'polite and formal',
  festive: 'cheerful and festive',
  urgent: 'short and urgent, without pressure or false claims',
} as const
const WRITING = {
  hinglish: 'Hinglish: Hindi in Latin letters, the way people in India text',
  english: 'simple English',
  hindi: 'simple Hindi in Devanagari',
} as const

/** Longer than any job people describe in one box. */
const MAX_ABOUT = 500

function systemPrompt(args: { tone: string; writing: string; category: string; business: string }): string {
  const [name, date, other] = [tBlank('name'), tBlank('date'), tBlank('other')]
  return `You write one WhatsApp template message for a business. It goes to many customers and Meta reviews it first.

Business: ${args.business || 'not given'}
Tone: ${args.tone}
Language: ${args.writing}
${
  args.category === 'Utility'
    ? 'Kind: an update the customer needs about their own order, meeting or account. No offers, no praise of the business, nothing that sells.'
    : 'Kind: an offer or a follow-up. One clear next step for the customer.'
}

Rules:
- At most 60 words. One or two short paragraphs. At most one emoji.
- Write [${name}] where the customer's name goes, [${date}] for a day, [${other}] for any other detail that differs per customer. Use no other brackets or braces.
- Greet with [${name}], but never start or end the message with a blank, and never put two blanks next to each other.
- Do not invent prices, discounts, dates, phone numbers, links or company names. Use only what the person wrote.
- Do not add "reply STOP": the message has a button for that.
Answer with the message only: no title, no quotes, no explanation.`
}

/** POST /api/ai/template (admin): { about, tone, writing, category } -> { text }. Nothing is stored. */
export async function POST(request: Request) {
  try {
    const { accountId, userId, account } = await requireRole('admin')
    const userLimit = await checkRateLimit(`ai-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = await checkRateLimit(`ai-draft-acct:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const about = typeof body.about === 'string' ? body.about.trim().slice(0, MAX_ABOUT) : ''
    if (!about) return NextResponse.json({ error: t('ai.templateAboutRequired') }, { status: 400 })

    const config = await loadAiConfig(supabaseAdmin(), accountId).catch((err) => {
      console.error('[ai/template] loadAiConfig error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), { code: 'key_decrypt_failed', status: 400 })
    })
    if (!config) {
      return NextResponse.json({ error: t('ai.notConfigured'), code: 'ai_not_configured' }, { status: 400 })
    }
    await refuseUnpaid(supabaseAdmin(), accountId, config)

    const { text, usage } = await callProvider({
      config,
      systemPrompt: systemPrompt({
        tone: TONES[body.tone as keyof typeof TONES] ?? TONES.friendly,
        writing: WRITING[body.writing as keyof typeof WRITING] ?? WRITING.hinglish,
        category: String(body.category),
        business: account.name,
      }),
      messages: [{ role: 'user', content: about }],
    })

    after(async () => {
      try {
        await logAiUsage(supabaseAdmin(), {
          accountId,
          conversationId: null,
          mode: 'draft',
          config,
          usage,
        })
      } catch (err) {
        console.error('[ai/template] usage log skipped:', err)
      }
    })

    // Some models wrap the message in quotes all the same.
    const message = text.trim().replace(/^["“]([\s\S]*)["”]$/, '$1').trim()
    return NextResponse.json({ text: message.slice(0, TEMPLATE_LIMITS.bodyMaxLength) })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
