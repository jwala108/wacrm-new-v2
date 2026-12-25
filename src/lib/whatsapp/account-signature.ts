import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from './encryption'
import {
  signatureMatches,
  verifyMetaWebhookSignature,
  type WebhookSigner,
} from './webhook-signature'

/**
 * Find the Meta App secret that signed a webhook delivery.
 *
 * The `META_APP_SECRET` env secrets are tried first, exactly as before.
 * If none matches, the secrets accounts saved for their own Meta App
 * (`account_meta_app_secrets`) are tried — but only those of the
 * accounts whose WABA, phone number, Page or Instagram account the
 * delivery names, so a body cannot make us decrypt every stored secret.
 *
 * Matching a secret here only proves the delivery came from *some*
 * connected app. `isSignedByAccountApp` must still confirm, per account,
 * that it was that account's own app before anything is written.
 */

/** Max WABA ids and phone number ids read from one body, each. */
const MAX_IDS = 20
/** Max accounts whose stored secret is tried for one delivery. */
const MAX_ACCOUNTS = 20
/** Meta object ids are numeric strings. */
const META_ID = /^[0-9]{1,64}$/
/** What Meta sends in X-Hub-Signature-256. */
const SIGNATURE_HEADER = /^sha256=[0-9a-f]{64}$/

function addId(target: Set<string>, value: unknown): void {
  if (target.size >= MAX_IDS) return
  if (typeof value === 'string' && META_ID.test(value)) target.add(value)
}

function collectIds(body: unknown): { wabaIds: string[]; phoneNumberIds: string[] } {
  const wabaIds = new Set<string>()
  const phoneNumberIds = new Set<string>()
  const entries = (body as { entry?: unknown } | null)?.entry
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      addId(wabaIds, (entry as { id?: unknown } | null)?.id)
      const changes = (entry as { changes?: unknown } | null)?.changes
      if (!Array.isArray(changes)) continue
      for (const change of changes) {
        const value = (change as { value?: { metadata?: { phone_number_id?: unknown } } } | null)
          ?.value
        addId(phoneNumberIds, value?.metadata?.phone_number_id)
      }
    }
  }
  return { wabaIds: [...wabaIds], phoneNumberIds: [...phoneNumberIds] }
}

async function accountIdsFor(
  db: SupabaseClient,
  table: 'whatsapp_config' | 'meta_pages',
  column: 'waba_id' | 'phone_number_id' | 'page_id' | 'instagram_id',
  ids: string[],
): Promise<string[]> {
  if (ids.length === 0) return []
  const { data, error } = await db.from(table).select('account_id').in(column, ids)
  if (error) {
    console.error(`[webhook] account secret lookup by ${column} failed:`, error.message)
    return []
  }
  return ((data ?? []) as { account_id: string }[]).map((row) => row.account_id)
}

export async function resolveWebhookSigner(
  db: SupabaseClient,
  rawBody: string,
  header: string | null,
): Promise<WebhookSigner | null> {
  const envSigner = verifyMetaWebhookSignature(rawBody, header)
  if (envSigner) return envSigner
  // Only a well-formed signature earns any DB work.
  if (!header || !SIGNATURE_HEADER.test(header)) return null

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return null
  }

  // An entry's id is the WABA, the Page or the Instagram account.
  const { wabaIds, phoneNumberIds } = collectIds(body)
  const object = (body as { object?: unknown } | null)?.object
  const found = await Promise.all(
    object === 'page' || object === 'instagram'
      ? [accountIdsFor(db, 'meta_pages', object === 'page' ? 'page_id' : 'instagram_id', wabaIds)]
      : [
          accountIdsFor(db, 'whatsapp_config', 'waba_id', wabaIds),
          accountIdsFor(db, 'whatsapp_config', 'phone_number_id', phoneNumberIds),
        ],
  )
  const accountIds = [...new Set(found.flat())].slice(0, MAX_ACCOUNTS)
  if (accountIds.length === 0) return null

  const { data, error } = await db
    .from('account_meta_app_secrets')
    .select('account_id, meta_app_secret')
    .in('account_id', accountIds)
  if (error) {
    console.error('[webhook] account_meta_app_secrets lookup failed:', error.message)
    return null
  }

  // Every candidate is compared (no early exit), like the env loop.
  let signingSecret: string | null = null
  for (const row of (data ?? []) as { account_id: string; meta_app_secret: string }[]) {
    let secret: string
    try {
      secret = decrypt(row.meta_app_secret)
    } catch {
      console.error(
        `[webhook] Meta app secret of account ${row.account_id} cannot be decrypted; skipped`,
      )
      continue
    }
    if (secret && signatureMatches(rawBody, header, secret)) signingSecret = secret
  }
  if (signingSecret === null) return null
  return { secret: signingSecret, hasOtherApps: true, source: 'account' }
}
