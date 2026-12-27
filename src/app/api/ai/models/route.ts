import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { listChatModels } from '@/lib/ai/models'
import { canReuseStoredAiKey, type StoredAiCredentials } from '@/lib/ai/stored-key'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const t = getT('Api')

const bad = (error: string) => NextResponse.json({ error }, { status: 400 })

/**
 * POST /api/ai/models  (admin+)
 *
 * Body: { provider, base_url?, api_key? }
 * Returns: { models } — the chat models this key can use, for the list in
 * Setup. Without `api_key` the stored key is used, but only for the
 * provider and address it was saved for.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-models:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const provider = body?.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openai_compatible') {
      return bad(t('ai.providerInvalid'))
    }
    const baseUrl =
      provider === 'openai_compatible' && typeof body?.base_url === 'string'
        ? body.base_url.trim()
        : null

    let apiKey = typeof body?.api_key === 'string' ? body.api_key.trim() : ''
    if (!apiKey) {
      const { data } = await supabaseAdmin()
        .from('ai_configs')
        .select('api_key, provider, base_url')
        .eq('account_id', accountId)
        .maybeSingle()
      const stored = data as (StoredAiCredentials & { api_key: string }) | null
      if (!stored?.api_key || !canReuseStoredAiKey(stored, provider, baseUrl)) {
        return bad(t('ai.enterApiKey'))
      }
      try {
        apiKey = decrypt(stored.api_key)
      } catch {
        return bad(t('ai.storedKeyReenter'))
      }
    }
    return NextResponse.json({ models: await listChatModels({ provider, baseUrl, apiKey }) })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 })
    }
    return toErrorResponse(err)
  }
}
