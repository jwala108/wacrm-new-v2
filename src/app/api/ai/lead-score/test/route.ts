import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { readSettings } from '@/lib/ai/lead-score'
import { loadGoals, readScore } from '@/lib/ai/score-reader'
import { AiError } from '@/lib/ai/types'
import { refuseUnpaid } from '@/lib/billing/stopped'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
const LEADS = 5

export const maxDuration = 90

/** POST /api/ai/lead-score/test  (admin+): unsaved settings on the newest chats. Saves nothing. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lead-score-ai:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const settings = readSettings(await request.json().catch(() => null))
    if (!settings) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    const config = await loadAiConfig(supabaseAdmin(), accountId, { requireActive: false })
    if (!config) return NextResponse.json({ error: t('ai.noAgentConfigured') }, { status: 400 })
    await refuseUnpaid(supabaseAdmin(), accountId, config)

    const [services, chats] = await Promise.all([
      loadGoals(supabase, accountId, settings),
      supabase
        .from('conversations')
        .select('id, contact:contacts(name, phone)')
        .eq('account_id', accountId)
        .is('trashed_at', null)
        .not('last_inbound_at', 'is', null)
        .order('last_inbound_at', { ascending: false })
        .limit(LEADS),
    ])
    if (chats.error) throw chats.error
    const rows = chats.data as unknown as { id: string; contact: { name: string | null; phone: string | null } | null }[]
    const admin = supabaseAdmin() // the usage log takes writes from the server only
    const leads = await Promise.all(
      rows.map(async (chat) => ({
        conversation_id: chat.id,
        name: chat.contact?.name || chat.contact?.phone || '',
        score: await readScore(admin, { accountId, conversationId: chat.id, config, settings, services }),
      })),
    )
    return NextResponse.json({ leads })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 502 })
    console.error('[ai/lead-score/test] error:', err)
    return toErrorResponse(err)
  }
}
