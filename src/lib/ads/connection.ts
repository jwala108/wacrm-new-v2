import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { metaToken } from './access'
import { DEFAULT_SETTINGS, getAdAccount, listAdAccounts, type AdAccount, type AdSettings } from './control'

export type Connection =
  | { state: 'ok'; token: string; account: AdAccount; settings: AdSettings }
  /** `choose`: the token sees several ad accounts, or none. */
  | { state: 'not_connected' | 'choose'; choices: AdAccount[]; settings: AdSettings }

export async function adSettings(db: SupabaseClient, accountId: string): Promise<AdSettings> {
  const { data, error } = await db
    .from('ad_settings').select('ad_account_id, can_change, daily_limit').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? { ...data, daily_limit: Number(data.daily_limit) } : DEFAULT_SETTINGS
}

export async function saveAdSettings(accountId: string, values: Partial<AdSettings>): Promise<void> {
  const { error } = await supabaseAdmin().from('ad_settings').upsert({ account_id: accountId, ...values })
  if (error) throw new Error(error.message)
}

/** The ad account the CRM works with. When the token sees only one, that is the one. */
export async function connectAds(db: SupabaseClient, accountId: string): Promise<Connection> {
  const settings = await adSettings(db, accountId)
  const token = await metaToken(db, accountId)
  if (!token) return { state: 'not_connected', choices: [], settings }
  if (settings.ad_account_id) {
    return { state: 'ok', token, account: await getAdAccount(settings.ad_account_id, token), settings }
  }
  const choices = await listAdAccounts(token)
  if (choices.length !== 1) return { state: 'choose', choices, settings }
  await saveAdSettings(accountId, { ad_account_id: choices[0].id })
  return { state: 'ok', token, account: choices[0], settings: { ...settings, ad_account_id: choices[0].id } }
}
