import type { SupabaseClient } from '@supabase/supabase-js'

import { getT } from '@/lib/i18n/translate'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { listChatModels } from './models'
import { normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'
import { AiError, type AiProvider, type ProviderConfig } from './types'
import { validateAiCredentials } from './validate'

// The keys and models of the platform (`agencyId` null) or of one agency.
// Only for who may see them: the routes check that first.

export interface KeyRow {
  id: string
  name: string
  provider: AiProvider
  base_url: string | null
}
export interface ModelRow {
  id: string
  key_id: string
  name: string
  about: string
  model: string
  cost_read: number
  cost_wrote: number
  price_read: number
  price_wrote: number
  is_on: boolean
  is_examiner: boolean
  /** Accounts that answer with it now. */
  used: number
}
export interface KeysAndModels {
  keys: KeyRow[]
  models: ModelRow[]
}

const t = getT('Api')
const PROVIDERS: AiProvider[] = ['openai', 'anthropic', 'openai_compatible']
/** Names that say who made it; clients read ours. */
const MAKERS = /open\s?ai|\bgpt|gemini|google|claude|anthropic|deep\s?seek|llama|qwen|mistral|\bgrok|open\s?router/i

const of = (agencyId: string | null) => ['agency_id', agencyId ? 'eq' : 'is', agencyId] as const

export async function loadKeysAndModels(db: SupabaseClient, agencyId: string | null): Promise<KeysAndModels> {
  const { data: keys, error } = await db.from('ai_model_keys').select('id, name, provider, base_url').filter(...of(agencyId)).order('created_at')
  if (error) throw error
  const { data: models, error: failed } = await db
    .from('ai_models')
    .select('id, key_id, name, about, model, cost_read, cost_wrote, price_read, price_wrote, is_on, is_examiner, used:ai_configs(count)')
    .in('key_id', keys.map((k) => k.id))
    .order('created_at')
  if (failed) throw failed
  return {
    keys: keys as KeyRow[],
    models: (models as unknown as (Omit<ModelRow, 'used'> & { used: { count: number }[] })[]).map((m) => ({ ...m, used: m.used[0]?.count ?? 0 })),
  }
}

/** What to tell the person; null when all went well. */
type Refused = { error: string; status: number } | null
const refuse = (error: string, status = 400): Refused => ({ error, status })

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const rate = (value: unknown) => (typeof value === 'number' && value >= 0 && value <= 1_000_000 ? Math.round(value * 100) / 100 : null)

async function ownKey(db: SupabaseClient, agencyId: string | null, id: unknown): Promise<(KeyRow & { api_key: string }) | null> {
  if (typeof id !== 'string') return null
  const { data, error } = await db.from('ai_model_keys').select('id, name, provider, base_url, api_key').eq('id', id).filter(...of(agencyId)).maybeSingle()
  if (error) throw error
  return data as (KeyRow & { api_key: string }) | null
}

/** The models a key can use; `raw` holds a saved key's id, or a new key. */
export async function modelsOfKey(db: SupabaseClient, agencyId: string | null, raw: Record<string, unknown>): Promise<string[] | Refused> {
  const connection = await readConnection(db, agencyId, raw)
  if ('error' in connection) return connection
  try {
    return await listChatModels(connection)
  } catch (err) {
    if (err instanceof AiError) return refuse(err.message)
    throw err
  }
}

async function readConnection(db: SupabaseClient, agencyId: string | null, raw: Record<string, unknown>): Promise<Omit<ProviderConfig, 'model'> | { error: string; status: number }> {
  const saved = raw.id === undefined ? null : await ownKey(db, agencyId, raw.id)
  if (raw.id !== undefined && !saved) return { error: t('common.notFound'), status: 404 }
  const provider = (raw.provider ?? saved?.provider) as AiProvider
  if (!PROVIDERS.includes(provider)) return { error: t('ai.providerInvalid'), status: 400 }
  const baseUrl = provider === 'openai_compatible' ? text(raw.base_url ?? saved?.base_url, 500) : null
  if (provider === 'openai_compatible') {
    if (!baseUrl) return { error: t('ai.baseUrlRequired'), status: 400 }
    try {
      normalizeOpenAiCompatibleBaseUrl(baseUrl)
    } catch (err) {
      return { error: err instanceof AiError ? err.message : t('ai.baseUrlInvalid'), status: 400 }
    }
  }
  const typed = text(raw.api_key, 500)
  // A saved key only goes to the company it was saved for.
  const same = saved && saved.provider === provider && saved.base_url === baseUrl
  if (!typed && !same) return { error: t('ai.apiKeyRequired'), status: 400 }
  return { provider, baseUrl, apiKey: typed || decrypt(saved!.api_key) }
}

export async function saveKey(db: SupabaseClient, agencyId: string | null, raw: Record<string, unknown>): Promise<Refused> {
  const name = text(raw.name, 40)
  if (!name) return refuse(t('common.invalidRequestBody'))
  const connection = await readConnection(db, agencyId, raw)
  if ('error' in connection) return connection
  try {
    await listChatModels(connection)
  } catch (err) {
    if (err instanceof AiError) return refuse(err.message)
    throw err
  }
  const values = { name, provider: connection.provider, base_url: connection.baseUrl, ...(text(raw.api_key, 500) && { api_key: encrypt(connection.apiKey) }) }
  const { error } = raw.id
    ? await db.from('ai_model_keys').update(values).eq('id', raw.id)
    : await db.from('ai_model_keys').insert({ ...values, agency_id: agencyId })
  if (error) throw error
  return null
}

export async function saveModel(db: SupabaseClient, agencyId: string | null, raw: Record<string, unknown>): Promise<Refused> {
  const key = await ownKey(db, agencyId, raw.key_id)
  if (!key) return refuse(t('common.notFound'), 404)
  const [name, about, model] = [text(raw.name, 40), text(raw.about, 120), text(raw.model, 200)]
  const rates = Object.fromEntries((['cost_read', 'cost_wrote', 'price_read', 'price_wrote'] as const).map((k) => [k, agencyId ? 0 : rate(raw[k])]))
  if (!name || !model || Object.values(rates).includes(null) || typeof raw.is_on !== 'boolean' || typeof raw.is_examiner !== 'boolean') {
    return refuse(t('common.invalidRequestBody'))
  }
  if (!agencyId && MAKERS.test(`${name} ${about}`)) return refuse(t('ai.hidesNobody'))

  const { keys, models } = await loadKeysAndModels(db, agencyId)
  const before = raw.id === undefined ? null : models.find((m) => m.id === raw.id)
  if (raw.id !== undefined && !before) return refuse(t('common.notFound'), 404)
  if (models.some((m) => m.id !== raw.id && m.name.toLowerCase() === name.toLowerCase())) return refuse(t('ai.nameTaken'), 409)
  if (!before || before.model !== model || before.key_id !== key.id) {
    try {
      await validateAiCredentials({ provider: key.provider, model, baseUrl: key.base_url, apiKey: decrypt(key.api_key) })
    } catch (err) {
      if (err instanceof AiError) return refuse(err.message)
      throw err
    }
  }
  const values = { key_id: key.id, name, about, model, ...rates, is_on: raw.is_on, is_examiner: raw.is_examiner }
  if (raw.is_examiner) {
    const { error } = await db.from('ai_models').update({ is_examiner: false }).in('key_id', keys.map((k) => k.id))
    if (error) throw error
  }
  const { error } = before ? await db.from('ai_models').update(values).eq('id', before.id) : await db.from('ai_models').insert(values)
  if (error) throw error
  return null
}

/** Never one that answers customers. */
export async function removeKeyOrModel(db: SupabaseClient, agencyId: string | null, what: { key?: unknown; model?: unknown }): Promise<Refused> {
  const { keys, models } = await loadKeysAndModels(db, agencyId)
  const isKey = what.key !== undefined
  const id = isKey ? what.key : what.model
  if (!(isKey ? keys : models).some((x) => x.id === id)) return refuse(t('common.notFound'), 404)
  if (models.some((m) => (isKey ? m.key_id : m.id) === id && m.used > 0)) return refuse(t('ai.modelInUse'), 409)
  const { error } = await db.from(isKey ? 'ai_model_keys' : 'ai_models').delete().eq('id', id)
  if (error) throw error
  return null
}
