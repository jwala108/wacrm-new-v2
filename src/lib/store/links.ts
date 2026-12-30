import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** The address of the CRM, for links that go out without a request to read it from. */
export async function appUrl(db: SupabaseClient): Promise<string> {
  const own = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (own) return own.replace(/\/$/, '')
  const { data } = await db.from('app_runtime').select('app_url').maybeSingle()
  if (!data?.app_url) throw new Error('The address of the CRM is not known')
  return String(data.app_url).replace(/\/$/, '')
}

/** A new link to send the documents of an order. Only its hash is kept, so an old one cannot be read back. */
export async function documentLink(db: SupabaseClient, orderId: string): Promise<string> {
  const token = randomBytes(24).toString('base64url')
  const base = await appUrl(db)
  const { error } = await db.from('store_links').insert({ token_hash: hashToken(token), order_id: orderId })
  if (error) throw new Error(error.message)
  return `${base}/u/${token}`
}
