import type { SupabaseClient } from '@supabase/supabase-js'

import type { Notification } from '@/types'
import { metaToken } from './access'
import { getAdAccount, listEntities, type AdEntity } from './control'

/** Stored in English; the notifications page shows its own translation. */
const TITLE = {
  rejected: 'Meta rejected an ad',
  rule: 'An ad needs a look',
  rule_off: 'A rule turned an ad off',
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

/** Null on the first look: old rejections are on the page, nobody needs a message for them. */
export function newlyRejected(ads: AdEntity[], told: string[] | null): AdEntity[] {
  return told === null ? [] : ads.filter((ad) => ad.state === 'rejected' && !told.includes(ad.id))
}

export async function watchAds(db: SupabaseClient): Promise<void> {
  const { data, error } = await db
    .from('ad_settings')
    .select('account_id, ad_account_id, told, checked_at, accounts!inner(disabled_at)')
    .not('ad_account_id', 'is', null)
    .is('accounts.disabled_at', null)
  if (error) return console.error('[ads/watch] settings:', error.message)
  for (const s of data) {
    try {
      const token = await metaToken(db, s.account_id)
      if (!token) continue
      const ads = await listEntities(await getAdAccount(s.ad_account_id, token), token, 'ad')
      const fresh = newlyRejected(ads, s.checked_at ? s.told : null)
      if (fresh.length) await tellAboutAds(db, s.account_id, 'rejected', fresh.map((ad) => ad.name).join(', '))
      const { error: failed } = await db.from('ad_settings').update({
        told: ads.filter((ad) => ad.state === 'rejected').map((ad) => ad.id),
        checked_at: new Date().toISOString(),
      }).eq('account_id', s.account_id)
      if (failed) throw new Error(failed.message)
    } catch (err) {
      console.error('[ads/watch] failed for one account:', err instanceof Error ? err.message : err)
    }
  }
}
