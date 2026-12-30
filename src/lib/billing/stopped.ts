import type { SupabaseClient } from '@supabase/supabase-js'

import { AiError, type ProviderConfig } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

/**
 * The accounts whose own limit stops this part until the month ends or the
 * limit is raised (check_spend_limits, migration 192), and for the AI those with
 * a bill the platform waits for no longer (migration 200). Fails open, like
 * account-blocked: a database hiccup must not stop a working account.
 */
export async function stoppedByLimit(db: SupabaseClient, part: 'whatsapp' | 'ai', accountIds: string[]): Promise<Set<string>> {
  if (accountIds.length === 0) return new Set()
  const { data, error } = await db
    .from('spend_limits').select('account_id').in('account_id', [...new Set(accountIds)]).eq(`${part}_stopped`, true)
  if (error) console.error('[billing] limits not read:', error.message)
  const stopped = new Set((data ?? []).map((l) => l.account_id as string))
  if (part === 'ai') {
    const { data: late, error: failed } = await db.rpc('ai_stopped_unpaid', { p_accounts: [...new Set(accountIds)] })
    if (failed) console.error('[billing] unpaid bills not read:', failed.message)
    for (const id of (late ?? []) as string[]) stopped.add(id)
  }
  return stopped
}

/** One of these runs on the platform's key, and the platform waits no longer for a bill. */
export async function unpaidFor(db: SupabaseClient, accountId: string, configs: (Pick<ProviderConfig, 'sold'> | null)[]): Promise<boolean> {
  if (!configs.some((c) => c?.sold?.billed)) return false
  const { data, error } = await db.rpc('ai_unpaid', { p_account: accountId })
  if (error) throw error
  return data === true
}

/** Before a paid call that a person asked for by a button, or that goes to a customer. */
export async function refuseUnpaid(db: SupabaseClient, accountId: string, config: Pick<ProviderConfig, 'sold'>): Promise<void> {
  if (await unpaidFor(db, accountId, [config])) throw new AiError(getT('Api')('ai.exam.errors.stopped'), { code: 'unpaid', status: 402 })
}
