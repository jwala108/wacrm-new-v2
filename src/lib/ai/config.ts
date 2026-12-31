import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { DEFAULT_PAUSE_HOURS } from './defaults'
import type { AiConfig, AiProvider, ProviderConfig } from './types'

/** A model of the platform or an agency, with its key. */
export const SOLD_COLUMNS =
  'id, name, model, cost_read, cost_wrote, price_read, price_wrote, key:ai_model_keys(agency_id, provider, base_url, api_key)'

export interface SoldRow {
  id: string
  name: string
  model: string
  cost_read: number
  cost_wrote: number
  price_read: number
  price_wrote: number
  key: { agency_id: string | null; provider: AiProvider; base_url: string | null; api_key: string }
}

/** `agencyId`: the agency of the account that uses it. */
export function soldConfig(row: SoldRow, agencyId: string | null): ProviderConfig {
  return {
    provider: row.key.provider,
    model: row.model,
    baseUrl: row.key.base_url,
    apiKey: decrypt(row.key.api_key),
    sold: {
      id: row.id,
      name: row.name,
      agencyId,
      billed: row.key.agency_id === null,
      price: { read: Number(row.price_read), wrote: Number(row.price_wrote) },
      cost: { read: Number(row.cost_read), wrote: Number(row.cost_wrote) },
    },
  }
}

interface AiConfigRow {
  provider: AiProvider | null
  model: string | null
  base_url: string | null
  api_key: string | null
  sold?: SoldRow | null
  account?: { agency_id: string | null } | null
  system_prompt: string | null
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  embeddings_api_key: string | null
  handoff_message: string | null
  draft_enabled: boolean
  resume_after_hours: number
  reply_count_reset_hours: number
}

const CONFIG_COLUMNS =
  'provider, model, base_url, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key, handoff_message, draft_enabled, resume_after_hours, reply_count_reset_hours'
const COLUMNS = `${CONFIG_COLUMNS}, sold:ai_models(${SOLD_COLUMNS}), account:accounts(agency_id)` as const

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored key can't be decrypted
 * (mismatched `ENCRYPTION_KEY`), so that distinct failure surfaces
 * rather than looking like "not configured".
 *
 * Needs the service-role client: the browser may not read a key.
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const { requireActive = true } = opts
  const { data, error } = await db
    .from('ai_configs')
    .select(COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as unknown as AiConfigRow
  // The Playground passes requireActive:false so an admin can test the
  // agent before flipping the master switch on.
  if (requireActive && !row.is_active) return null
  // A model of the platform or the agency goes before a key of the account.
  const connection = row.sold
    ? soldConfig(row.sold, row.account?.agency_id ?? null)
    : row.api_key && row.provider && row.model
      ? { provider: row.provider, model: row.model, baseUrl: row.base_url, apiKey: decrypt(row.api_key) }
      : null
  if (!connection) return null

  // The embeddings key is optional and independent of the chat key —
  // a corrupt/undecryptable one should downgrade to lexical KB, not
  // take down draft/auto-reply, so decrypt failures are swallowed here.
  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      // Not silent — a rotated/mismatched ENCRYPTION_KEY here means
      // semantic search quietly stops working, so leave a breadcrumb.
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`,
      )
      embeddingsApiKey = null
    }
  }

  return {
    ...connection,
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id,
    embeddingsApiKey,
    handoffMessage: row.handoff_message ?? null,
    draftEnabled: row.draft_enabled !== false,
    resumeAfterHours: row.resume_after_hours ?? DEFAULT_PAUSE_HOURS,
    replyCountResetHours: row.reply_count_reset_hours ?? DEFAULT_PAUSE_HOURS,
  }
}

/**
 * Load + decrypt just the embeddings key, independent of `is_active`.
 * Used by the knowledge-base ingest routes so the KB gets embedded (and
 * semantic search works) whenever an embeddings key is present, even if
 * the assistant's master switch is currently off.
 *
 * Returns `{ key, corrupt }`: `key` is null when there's no key OR it
 * can't be decrypted; `corrupt` distinguishes those cases so callers can
 * warn ("a key is set but unusable") rather than silently indexing
 * lexical-only and reporting success.
 */
export async function loadEmbeddingsKey(
  db: SupabaseClient,
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean }> {
  const { data, error } = await db
    .from('ai_configs')
    .select('embeddings_api_key')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error || !data?.embeddings_api_key) return { key: null, corrupt: false }
  try {
    return { key: decrypt(data.embeddings_api_key), corrupt: false }
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`,
    )
    return { key: null, corrupt: true }
  }
}

/** A model by its id, without asking whether this account may choose it: never for an id that came from a browser. */
export async function soldModel(db: SupabaseClient, accountId: string, id: string): Promise<ProviderConfig | null> {
  const [model, account] = await Promise.all([
    db.from('ai_models').select(SOLD_COLUMNS).eq('id', id).maybeSingle(),
    db.from('accounts').select('agency_id').eq('id', accountId).single(),
  ])
  if (model.error ?? account.error) throw model.error ?? account.error
  return model.data ? soldConfig(model.data as unknown as SoldRow, account.data!.agency_id) : null
}

/** One model somebody chose. Null when it is not offered to this account (any more). */
export async function modelConfig(
  db: SupabaseClient,
  accountId: string,
  choice: { id: string } | { name: string },
): Promise<ProviderConfig | null> {
  if ('id' in choice) {
    const [offered, live, model] = await Promise.all([
      db.rpc('ai_models_for', { p_account: accountId }),
      db.from('ai_configs').select('model_id').eq('account_id', accountId).maybeSingle(),
      soldModel(db, accountId, choice.id),
    ])
    const failed = offered.error ?? live.error
    if (failed) throw failed
    // The browser may write a draft, so its model can be anybody's. The live one was checked when it was chosen (check_ai_model).
    if (choice.id !== live.data?.model_id && !(offered.data as { id: string }[]).some((m) => m.id === choice.id)) return null
    return model
  }
  const { data, error } = await db.from('ai_configs').select('provider, base_url, api_key').eq('account_id', accountId).maybeSingle()
  if (error) throw error
  return data?.api_key && data.provider
    ? { provider: data.provider, model: choice.name, baseUrl: data.base_url, apiKey: decrypt(data.api_key) }
    : null
}
