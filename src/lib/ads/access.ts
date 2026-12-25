import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import type { MetaAd } from './meta-ads'
import type { AdLeads, SpendState } from './report'

/** The account's Meta token. Null when WhatsApp is not connected. */
export async function metaToken(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from('whatsapp_config').select('access_token').eq('account_id', accountId).maybeSingle()
  return data?.access_token ? decrypt(data.access_token) : null
}

export function stateOf(error: unknown): Exclude<SpendState, 'ok' | 'partial' | 'hidden' | 'mixed'> {
  if (!(error instanceof MetaApiError)) return 'failed'
  if (error.code === 190) return 'token'
  // 100 with "does not exist or missing permissions" is how Meta answers for
  // an ad the token may not see.
  const code = error.code ?? 0
  return code === 10 || code === 100 || (code >= 200 && code < 300) ? 'access' : 'failed'
}

/** Meta's ids are numbers; "unknown" is a lead whose ad Meta did not name. */
export const adIds = (counted: AdLeads) => counted.ads.map((ad) => ad.id).filter((id) => /^\d+$/.test(id))

export function campaignsByAccount(ads: MetaAd[]): [account: string, campaigns: string[]][] {
  const found = new Map<string, Set<string>>()
  for (const ad of ads) found.set(ad.accountId, (found.get(ad.accountId) ?? new Set()).add(ad.campaign.id))
  return [...found].map(([account, of]) => [account, [...of].sort()])
}
