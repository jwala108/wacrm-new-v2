import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { MAX_PAUSE_HOURS } from '@/lib/ai/defaults'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { draftAgent, hasDraft, savesToDraft, type AgentDraft } from '@/lib/ai/agent-draft'
import { getT } from '@/lib/i18n/translate'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const t = getT('Api')

/** The most replies the agent may send in one chat before a handover. */
const MAX_REPLIES_LIMIT = 20
const MAX_INSTRUCTIONS_LENGTH = 40_000
const MAX_HANDOFF_MESSAGE_LENGTH = 1_000

/** Drafts for the team work at once; customers get no replies until the agent is switched on. */
const NEW_AGENT = { is_active: true, auto_reply_enabled: false, auto_reply_max_per_conversation: MAX_REPLIES_LIMIT }

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. The encrypted key is NEVER returned — only a
 * `has_key` flag; the settings form shows a masked placeholder.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()

    const { data, error } = await supabaseAdmin()
      .from('ai_configs')
      // `api_key` is selected only to derive `has_key` — it is stripped
      // out below and never returned to the client.
      .select(
        'provider, model, model_id, draft, base_url, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, handoff_message, draft_enabled, resume_after_hours, reply_count_reset_hours, api_key, embeddings_api_key',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      console.error('[ai/config GET] fetch error:', error)
      return NextResponse.json(
        { error: t('ai.loadConfigFailed') },
        { status: 500 },
      )
    }

    const { data: agency } = await supabaseAdmin().from('accounts').select('agency_id').eq('id', accountId).single()
    const [offered, own] = await Promise.all([
      supabaseAdmin().rpc('ai_models_for', { p_account: accountId }),
      supabaseAdmin().rpc('may_use_own_ai_key', { p_agency: agency?.agency_id ?? null }),
    ])
    if (offered.error ?? own.error) throw offered.error ?? own.error
    const choices = { models: offered.data, own_key: own.data === true }
    if (!data) return NextResponse.json({ configured: false, ...choices })
    // The keys are selected only to derive the has_* flags; neither is
    // returned to the client.
    const { api_key, embeddings_api_key, draft, ...safe } = data
    let modelName = data.model
    if (data.model_id) {
      const { data: model } = await supabaseAdmin().from('ai_models').select('name').eq('id', data.model_id).single()
      modelName = model?.name ?? null
    }
    return NextResponse.json({
      configured: !!data.model_id || !!api_key,
      has_key: !!api_key,
      has_embeddings_key: !!embeddings_api_key,
      ...choices,
      ...safe,
      model_name: modelName,
      draft: draft as AgentDraft | null,
      has_draft: await hasDraft(supabaseAdmin(), accountId),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Connect the account's AI provider: provider, model, base URL and keys.
 * How the agent behaves is saved by PATCH below. Validates the key with the provider
 * before persisting (mirrors the WhatsApp config verifying with Meta
 * first), then stores the key AES-256-GCM-encrypted. When `api_key` is
 * omitted the existing stored key is reused (the form sends it only
 * when the user re-enters it).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = await checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad(t('common.invalidRequestBody'))

    const { data: existing } = await supabaseAdmin()
      .from('ai_configs')
      .select('id, provider, model, model_id, base_url, api_key')
      .eq('account_id', accountId)
      .maybeSingle()

    // While customers get answers another model is a draft, like the texts.
    const toDraft = async () => Boolean(existing && (existing.model_id || existing.api_key)) && savesToDraft(supabaseAdmin(), accountId)

    // A model of the platform or the agency; it has its own key.
    if (typeof body.model_id === 'string') {
      const { data: offered } = await supabaseAdmin().rpc('ai_models_for', { p_account: accountId })
      if (!(offered as { id: string }[] | null)?.some((m) => m.id === body.model_id)) return bad(t('ai.modelNotOffered'))
      if (await toDraft()) {
        await draftAgent(supabaseAdmin(), accountId, { model: { id: body.model_id } })
        return NextResponse.json({ success: true, draft: true })
      }
      const { error: failed } = existing
        ? await supabaseAdmin().from('ai_configs').update({ model_id: body.model_id }).eq('account_id', accountId)
        : await supabaseAdmin().from('ai_configs').insert({ ...NEW_AGENT, account_id: accountId, created_by: userId, model_id: body.model_id })
      if (failed) throw failed
      return NextResponse.json({ success: true })
    }

    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openai_compatible') {
      return bad(t('ai.providerInvalid'))
    }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad(t('ai.modelRequired'))

    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    // Embeddings key (optional, for semantic KB search): a non-empty
    // string sets/replaces it; an explicit null clears it; absent leaves
    // it unchanged. The form only sends it when the admin edits it.
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null

    // A key that is already there keeps working; a new one needs the word of the platform.
    if (rawKey) {
      const { data: agency } = await supabaseAdmin().from('accounts').select('agency_id').eq('id', accountId).single()
      const { data: may } = await supabaseAdmin().rpc('may_use_own_ai_key', { p_agency: agency?.agency_id ?? null })
      if (!may) return NextResponse.json({ error: t('ai.ownKeyClosed') }, { status: 403 })
    }

    // Reuse the stored key when the form didn't send a fresh one.
    let apiKeyPlain: string
    let baseUrl: string | null = null
    if (provider === 'openai_compatible') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === 'openai_compatible'
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return bad(t('ai.baseUrlRequired'))
      try {
        normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return bad(err instanceof AiError ? err.message : t('ai.baseUrlInvalid'))
      }
      baseUrl = candidate
    }
    if (rawKey) {
      apiKeyPlain = rawKey
    } else if (existing?.api_key && canReuseStoredAiKey(existing, provider, baseUrl)) {
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return bad(t('ai.storedKeyReenter'))
      }
    } else {
      return bad(t('ai.apiKeyRequired'))
    }

    // Only spend a provider round-trip when the credentials that affect
    // reachability actually changed.
    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      model !== existing.model ||
      baseUrl !== (existing.base_url ?? null)

    if (credentialsChanged) {
      try {
        await validateAiCredentials({
          provider,
          model,
          apiKey: apiKeyPlain,
          baseUrl,
        })
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] validation error:', err)
        return bad(t('ai.validateWithProviderFailed'))
      }
    }

    // Validate a new embeddings key before storing (a cheap 1-input
    // embed), same "verify before save" discipline as the chat key.
    if (rawEmbeddingsKey) {
      try {
        await embedTexts(rawEmbeddingsKey, ['ping'])
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: t('ai.embeddingsKeyError', { message: err.message }), code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] embeddings validation error:', err)
        return bad(t('ai.validateEmbeddingsFailed'))
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null
    const shared: Record<string, unknown> = {
      model_id: null,
      provider,
      model,
      base_url: baseUrl,
    }
    if (rawEmbeddingsKey) {
      shared.embeddings_api_key = encrypt(rawEmbeddingsKey)
    } else if (clearEmbeddingsKey) {
      shared.embeddings_api_key = null
    }

    // shortcut: a key of another company answers customers at once when the live
    // model runs on the old key. A row holds one key; keep two when somebody needs it.
    const sameCompany = existing?.provider === provider && (existing.base_url ?? null) === baseUrl
    const asDraft = Boolean(existing?.model_id || sameCompany) && (await toDraft())
    if (asDraft) {
      delete shared.model_id
      delete shared.model
    }

    if (existing) {
      const { error: upErr } = await supabase
        .from('ai_configs')
        .update(encryptedKey ? { ...shared, api_key: encryptedKey } : shared)
        .eq('account_id', accountId)
      if (upErr) {
        console.error('[ai/config POST] update error:', upErr)
        return NextResponse.json(
          { error: t('ai.saveConfigFailed') },
          { status: 500 },
        )
      }
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        ...NEW_AGENT,
        api_key: encryptedKey, // guaranteed non-null: rawKey required when no existing row
        ...shared,
      })
      if (insErr) {
        console.error('[ai/config POST] insert error:', insErr)
        return NextResponse.json(
          { error: t('ai.saveConfigFailed') },
          { status: 500 },
        )
      }
    }

    // The search key alone says nothing about the model.
    if (asDraft && !('embeddings_api_key' in body)) await draftAgent(supabaseAdmin(), accountId, { model: { name: model } })
    return NextResponse.json({ success: true, ...(asDraft && { draft: true }) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/ai/config  (admin+)
 *
 * Change how the agent behaves. Only the fields that are sent are
 * touched, so each box in Setup saves by itself:
 *   system_prompt, handoff_message   text, or null for the ready-made one
 *   target                           where system_prompt goes: 'draft' or 'live'. Without it,
 *                                    the draft while customers get answers.
 *   auto_reply_enabled               the agent answers customers
 *   draft_enabled                    "Draft with AI" in the inbox
 *   auto_reply_max_per_conversation  1 to 20
 *   handoff_agent_id                 a member, or null for the shared queue
 *   resume_after_hours               0 to 720, 0 = never by itself
 *   reply_count_reset_hours          0 to 720, 0 = never
 */
export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = await checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return bad(t('common.invalidRequestBody'))

    const { data: existing, error: loadErr } = await supabase
      .from('ai_configs')
      .select('is_active, auto_reply_enabled, draft_enabled')
      .eq('account_id', accountId)
      .maybeSingle()
    if (loadErr) {
      console.error('[ai/config PATCH] fetch error:', loadErr)
      return NextResponse.json({ error: t('ai.loadConfigFailed') }, { status: 500 })
    }
    if (!existing) return bad(t('ai.noAgentConfigured'))

    const { target } = body
    if (target !== undefined && target !== 'draft' && target !== 'live') return bad(t('common.invalidRequestBody'))
    const update: Record<string, unknown> = {}

    for (const [field, max] of [
      ['system_prompt', MAX_INSTRUCTIONS_LENGTH],
      ['handoff_message', MAX_HANDOFF_MESSAGE_LENGTH],
    ] as const) {
      if (!(field in body)) continue
      const text = typeof body[field] === 'string' ? body[field].trim() : ''
      if (text.length > max) return bad(t('ai.textTooLong', { max }))
      update[field] = text || null
    }

    if ('auto_reply_max_per_conversation' in body) {
      const max = Number(body.auto_reply_max_per_conversation)
      if (!Number.isFinite(max)) return bad(t('common.invalidRequestBody'))
      update.auto_reply_max_per_conversation = Math.min(
        MAX_REPLIES_LIMIT,
        Math.max(1, Math.floor(max)),
      )
    }

    for (const field of ['resume_after_hours', 'reply_count_reset_hours'] as const) {
      if (!(field in body)) continue
      const hours = body[field]
      if (!Number.isInteger(hours) || Number(hours) < 0 || Number(hours) > MAX_PAUSE_HOURS) {
        return bad(t('common.invalidRequestBody'))
      }
      update[field] = hours
    }

    if ('handoff_agent_id' in body) {
      const target =
        typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
      if (target) {
        // Must be a member, else the chat would go to a stranger.
        const { data: member } = await supabase
          .from('profiles')
          .select('user_id')
          .eq('account_id', accountId)
          .eq('user_id', target)
          .maybeSingle()
        if (!member) return bad(t('ai.handoffNotMember'))
      }
      update.handoff_agent_id = target || null
    }

    const switches = ['auto_reply_enabled', 'draft_enabled'] as const
    if (switches.some((field) => field in body)) {
      // `is_active` is the master switch behind both: with it off, neither
      // was working, whatever its own value says.
      for (const field of switches) {
        update[field] =
          field in body ? body[field] === true : existing.is_active && existing[field] !== false
      }
      update.is_active = update.auto_reply_enabled === true || update.draft_enabled === true
    }

    if (Object.keys(update).length === 0) return bad(t('common.invalidRequestBody'))

    if ('system_prompt' in update && target !== 'live' && (target === 'draft' || (await savesToDraft(supabaseAdmin(), accountId)))) {
      await draftAgent(supabaseAdmin(), accountId, { prompt: update.system_prompt as string | null })
      delete update.system_prompt
      if (Object.keys(update).length === 0) return NextResponse.json({ success: true, draft: true })
    }

    const { error } = await supabase
      .from('ai_configs')
      .update(update)
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/config PATCH] update error:', error)
      return NextResponse.json({ error: t('ai.saveConfigFailed') }, { status: 500 })
    }
    // A draft pasted into Live waits for nothing any more.
    if ('system_prompt' in update && target === 'live') await draftAgent(supabaseAdmin(), accountId, {})
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 *
 * Removes the account's AI config (turns everything off and forgets the
 * key). Also used to recover from a corrupted encrypted key.
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/config DELETE] error:', error)
      return NextResponse.json(
        { error: t('ai.deleteConfigFailed') },
        { status: 500 },
      )
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
