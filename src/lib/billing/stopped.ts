import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The accounts whose own limit stops this part until the month ends or the
 * limit is raised (check_spend_limits, migration 192). Fails open, like
 * account-blocked: a database hiccup must not stop a working account.
 */
export async function stoppedByLimit(db: SupabaseClient, part: 'whatsapp' | 'ai', accountIds: string[]): Promise<Set<string>> {
  if (accountIds.length === 0) return new Set()
  const { data, error } = await db
    .from('spend_limits').select('account_id').in('account_id', [...new Set(accountIds)]).eq(`${part}_stopped`, true)
  if (error) console.error('[billing] limits not read:', error.message)
  return new Set((data ?? []).map((l) => l.account_id as string))
}
