import type { SupabaseClient } from '@supabase/supabase-js'

import { featureOn } from '@/lib/features/server'
import { metaToken } from './access'
import { sendDueAudiences } from './audiences'
import { getAdAccount, listEntities, type AdEntity } from './control'
import { checkRules } from './rules'
import { tellAboutAds } from './tell'

/** Null on the first look: old rejections are on the page, nobody needs a message for them. */
export function newlyRejected(ads: AdEntity[], told: string[] | null): AdEntity[] {
  return told === null ? [] : ads.filter((ad) => ad.state === 'rejected' && !told.includes(ad.id))
}

export async function watchAds(db: SupabaseClient): Promise<void> {
  const { data, error } = await db
    .from('ad_settings')
    .select('account_id, ad_account_id, can_change, told, checked_at, accounts!inner(disabled_at)')
    .not('ad_account_id', 'is', null)
    .is('accounts.disabled_at', null)
  if (error) return console.error('[ads/watch] settings:', error.message)
  for (const s of data) {
    try {
      if (!(await featureOn(db, s.account_id, 'ads'))) continue
      const token = await metaToken(db, s.account_id)
      if (!token) continue
      const account = await getAdAccount(s.ad_account_id, token)
      const ads = await listEntities(account, token, 'ad')
      const fresh = newlyRejected(ads, s.checked_at ? s.told : null)
      if (fresh.length) await tellAboutAds(db, s.account_id, 'rejected', fresh.map((ad) => ad.name).join(', '))
      const { error: failed } = await db.from('ad_settings').update({
        told: ads.filter((ad) => ad.state === 'rejected').map((ad) => ad.id),
        checked_at: new Date().toISOString(),
      }).eq('account_id', s.account_id)
      if (failed) throw new Error(failed.message)
      // One that fails must not keep the other from its turn.
      const done = await Promise.allSettled([
        checkRules(db, s.account_id, account, token, ads, s.can_change),
        (async () => {
          if (await featureOn(db, s.account_id, 'audiences')) await sendDueAudiences(db, s.account_id, account, token)
        })(),
      ])
      for (const d of done) if (d.status === 'rejected') console.error('[ads/watch] failed for one account:', d.reason)
    } catch (err) {
      console.error('[ads/watch] failed for one account:', err instanceof Error ? err.message : err)
    }
  }
}
