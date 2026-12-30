import type { SupabaseClient } from '@supabase/supabase-js'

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
