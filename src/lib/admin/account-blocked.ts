// ============================================================
// Is an account blocked by the platform admin (accounts.disabled_at)?
//
// RLS already shuts a blocked account out of the dashboard; these
// helpers are for the service-role paths that bypass RLS: public API
// keys, the WhatsApp webhook's bots and the crons.
//
// Both fail OPEN: on a read error the account counts as not blocked
// and only the error message is logged. A database hiccup must never
// stop a working account's bots.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function isAccountBlocked(
  db: SupabaseClient,
  accountId: string
): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('accounts')
      .select('disabled_at')
      .eq('id', accountId)
      .maybeSingle()
    if (error) {
      console.error('[account-blocked] read failed:', error.message)
      return false
    }
    return Boolean(data?.disabled_at)
  } catch (err) {
    console.error('[account-blocked] read failed:', errorMessage(err))
    return false
  }
}

/** The subset of `accountIds` that is blocked. */
export async function blockedAccountIds(
  db: SupabaseClient,
  accountIds: string[]
): Promise<Set<string>> {
  const ids = [...new Set(accountIds)]
  if (ids.length === 0) return new Set()
  try {
    const { data, error } = await db
      .from('accounts')
      .select('id, disabled_at')
      .in('id', ids)
    if (error) {
      console.error('[account-blocked] read failed:', error.message)
      return new Set()
    }
    return new Set(
      ((data ?? []) as { id: string; disabled_at: string | null }[])
        .filter((a) => a.disabled_at)
        .map((a) => a.id)
    )
  } catch (err) {
    console.error('[account-blocked] read failed:', errorMessage(err))
    return new Set()
  }
}
