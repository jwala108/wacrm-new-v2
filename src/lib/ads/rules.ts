import type { SupabaseClient } from '@supabase/supabase-js'

import { logTeam } from '@/lib/account/log-team'
import { addDays } from '@/lib/dashboard/period'
import { changeEntity, getEntity, type AdAccount, type AdEntity } from './control'
import { getMetaSpendPerAd, getMetaTimeZone } from './meta-ads'
import { tellAboutAds } from './tell'

export interface AdRule {
  id: string
  /** Null: the rule is about ads that bring nobody. */
  stage_id: string | null
  /** The most one lead of the stage may cost. */
  cost: number | null
  spent: number
  action: 'tell' | 'off'
  is_on: boolean
  caught: string[]
  created_at: string
}
export const RULE_COLUMNS = 'id, stage_id, cost, spent, action, is_on, caught, created_at'

/** What one ad spent and brought in the last 7 days. */
export interface AdWeek {
  id: string
  name: string
  spend: number
  leads: number
  stages: Record<string, number>
}

/** In its first two weeks a rule only tells, so its choices can be seen first. */
export const onlyTellsUntil = (rule: Pick<AdRule, 'created_at'>) => Date.parse(rule.created_at) + 14 * 86_400_000

export function catches(rule: Pick<AdRule, 'stage_id' | 'cost' | 'spent'>, ad: AdWeek): boolean {
  if (ad.spend < rule.spent) return false
  if (!rule.stage_id) return ad.leads === 0
  // Nobody in the stage yet: one lead there costs at least all that was spent.
  return ad.spend / Math.max(1, ad.stages[rule.stage_id] ?? 0) > rule.cost!
}

export async function adWeek(db: SupabaseClient, accountId: string, account: AdAccount, token: string): Promise<AdWeek[]> {
  // Meta's days are the ad account's days, so the leads are counted in the same.
  const zone = (await getMetaTimeZone(account.id, token)) ?? 'UTC'
  const until = new Date().toLocaleDateString('en-CA', { timeZone: zone })
  const since = addDays(until, -6)
  const [spent, counted] = await Promise.all([
    getMetaSpendPerAd(account.id, { since, until }, token),
    db.rpc('ad_lead_counts', { p_account_id: accountId, p_from: since, p_tz: zone }),
  ])
  if (counted.error) throw new Error(counted.error.message)
  const leads = counted.data as Record<string, Pick<AdWeek, 'leads' | 'stages'>>
  return spent.map((s) => ({ id: s.adId, name: s.name, spend: s.spend, ...(leads[s.adId] ?? { leads: 0, stages: {} }) }))
}

/** `ads`: every ad as Meta has it now. */
export async function checkRules(
  db: SupabaseClient, accountId: string, account: AdAccount, token: string, ads: AdEntity[], canChange: boolean,
): Promise<void> {
  const { data, error } = await db.from('ad_rules').select(RULE_COLUMNS).eq('account_id', accountId).eq('is_on', true).order('created_at')
  if (error) throw new Error(error.message)
  if (!data.length) return
  const running = new Set(ads.filter((ad) => ad.state === 'running').map((ad) => ad.id))
  const week = (await adWeek(db, accountId, account, token)).filter((ad) => running.has(ad.id))

  const off = new Set<string>()
  for (const rule of data as AdRule[]) {
    const caught = week.filter((ad) => !off.has(ad.id) && catches(rule, ad))
    const turnsOff = rule.action === 'off' && canChange && Date.now() >= onlyTellsUntil(rule)
    const news: string[] = []
    const kept: string[] = []
    for (const ad of caught) {
      if (turnsOff && (await turnOff(accountId, account, token, ad))) off.add(ad.id)
      else {
        kept.push(ad.id)
        if (!rule.caught.includes(ad.id)) news.push(ad.name)
      }
    }
    const stopped = caught.filter((ad) => off.has(ad.id)).map((ad) => ad.name)
    // Saved before anybody is told: a message too few is better than one every hour.
    const { error: failed } = await db.from('ad_rules').update({ caught: kept }).eq('id', rule.id)
    if (failed) throw new Error(failed.message)
    if (stopped.length) await tellAboutAds(db, accountId, 'rule_off', stopped.join(', '))
    if (news.length) await tellAboutAds(db, accountId, 'rule', news.join(', '))
  }
}

/** False when Meta refuses; the rule then only tells. */
async function turnOff(accountId: string, account: AdAccount, token: string, ad: AdWeek): Promise<boolean> {
  try {
    const now = await getEntity(account, token, 'ad', ad.id)
    if (now?.on) {
      await changeEntity(account, token, ad.id, { on: false })
      await logTeam(accountId, null, 'Data', 'ad_off', { name: ad.name })
    }
    return true
  } catch (err) {
    console.error('[ads/rules] could not turn off an ad:', err instanceof Error ? err.message : err)
    return false
  }
}
