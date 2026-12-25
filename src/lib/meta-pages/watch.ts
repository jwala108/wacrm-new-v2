import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { all, reasonOf, type MetaPage } from './pages'

const MINUTE = 60_000
/** A check that fails once is often a hiccup at Meta. */
const FAILING_FOR = 10 * MINUTE
/** How often to ask Meta whether an ad runs. */
const LOOK_AGAIN = 60 * MINUTE

export function hasStopped(page: Pick<MetaPage, 'leads_failing_since'>, now = Date.now()): boolean {
  return Boolean(page.leads_failing_since) && now - Date.parse(page.leads_failing_since!) >= FAILING_FOR
}

interface RunningAd { id: string; name?: string; created_time?: string; effective_status?: string; adset?: { promoted_object?: { page_id?: string }; destination_type?: string; start_time?: string } }

/** Ads for the lead forms of this Page that have run for the whole time. */
export function runningFor(ads: RunningAd[], pageId: string, since: number): RunningAd[] {
  return ads.filter((ad) =>
    ad.effective_status === 'ACTIVE'
    && (ad.adset?.promoted_object?.page_id ?? pageId) === pageId
    && Date.parse(ad.adset?.start_time ?? ad.created_time ?? '') <= since
    && Date.parse(ad.created_time ?? '') <= since)
}

const FIELDS = 'id,name,created_time,effective_status,adset{destination_type,promoted_object,start_time}'

/** Every running form ad of the ad account; without one, the ads that brought leads lately. */
async function formAds(db: SupabaseClient, page: MetaPage): Promise<RunningAd[]> {
  const token = await metaToken(db, page.account_id)
  if (!token) return []
  const { data: settings } = await db.from('ad_settings').select('ad_account_id').eq('account_id', page.account_id).maybeSingle()
  if (settings?.ad_account_id) {
    const ads = await all<RunningAd>(token, `act_${String(settings.ad_account_id).replace(/^act_/, '')}/ads?fields=${FIELDS}&effective_status=${encodeURIComponent('["ACTIVE"]')}&limit=200`)
    return ads.filter((ad) => ad.adset?.destination_type === 'ON_AD')
  }
  const { data } = await db.from('form_leads').select('ad_id')
    .eq('account_id', page.account_id).eq('page_id', page.page_id).not('ad_id', 'is', null)
    .order('lead_at', { ascending: false }).limit(200)
  const ids = [...new Set((data ?? []).map((lead) => lead.ad_id as string))].slice(0, 10)
  const answers = await Promise.allSettled(ids.map((id) => metaCall(token, `${id}?fields=${FIELDS}`)))
  return answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value as unknown as RunningAd] : []))
}

/** Tells the team, once each time, that leads stopped or that a running ad brings none. */
export async function watchPage(db: SupabaseClient, pageId: string, now = Date.now()): Promise<void> {
  const { data: page } = await db.from('meta_pages').select('*').eq('id', pageId).single<MetaPage>()
  if (!page?.leads_on || !page.tell_stop) return
  const tell = (type: string, title: string, body: string) => db.rpc('tell_team', {
    p_account_id: page.account_id, p_who: page.tell_who, p_type: type, p_title: title, p_body: body,
  })
  const save = (values: Partial<MetaPage>) => db.from('meta_pages').update(values).eq('id', page.id)
  const stamp = new Date(now).toISOString()

  if (hasStopped(page, now)) {
    if (page.stop_told_at) return
    await save({ stop_told_at: stamp })
    await tell('leads_stopped', 'Form leads stopped coming in', `${page.name}: ${page.leads_problem}`)
    return
  }
  if (!page.quiet_hours || page.leads_problem) return
  if (page.quiet_checked_at && now - Date.parse(page.quiet_checked_at) < LOOK_AGAIN) return
  await save({ quiet_checked_at: stamp })
  const since = now - page.quiet_hours * 60 * MINUTE
  const { data: last } = await db.from('form_leads').select('created_at').eq('account_id', page.account_id).eq('page_id', page.page_id)
    .is('import_id', null).eq('is_test', false).order('created_at', { ascending: false }).limit(1)
  const lastAt = Date.parse(last?.[0]?.created_at ?? page.leads_since ?? stamp)
  // Told already, and nothing came since.
  if (lastAt > since || Date.parse(page.leads_since ?? stamp) > since || (page.quiet_told_at && Date.parse(page.quiet_told_at) > lastAt)) return
  try {
    const running = runningFor(await formAds(db, page), page.page_id, since)
    if (!running.length) return
    await save({ quiet_told_at: stamp })
    await tell('leads_quiet', 'An ad runs but no lead comes', `${page.name}: ${running.map((ad) => ad.name ?? ad.id).slice(0, 3).join(', ')}`)
  } catch (err) {
    // The token may not read ads: then this check has nothing to say.
    console.warn(`[form-leads] ads of page ${page.page_id}:`, reasonOf(err))
  }
}
