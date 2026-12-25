import type { SupabaseClient } from '@supabase/supabase-js'

import type { Notification } from '@/types'

/** Stored in English; the notifications page shows its own translation. */
const TITLE = {
  rejected: 'Meta rejected an ad',
  rule: 'An ad needs a look',
  rule_off: 'A rule turned an ad off',
  event_failed: 'An event did not go through',
} satisfies Record<NonNullable<Notification['ad_alert']>, string>

/** One line for the owner and every admin. */
export async function tellAboutAds(
  db: SupabaseClient,
  accountId: string,
  alert: keyof typeof TITLE,
  body: string,
): Promise<void> {
  const { data: people, error } = await db
    .from('profiles').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin']).is('blocked_at', null)
  if (error) throw new Error(error.message)
  if (!people.length) return
  const { error: failed } = await db.from('notifications').insert(
    people.map((p) => ({ account_id: accountId, user_id: p.user_id, type: 'needs_you', ad_alert: alert, title: TITLE[alert], body })),
  )
  if (failed) throw new Error(failed.message)
}
