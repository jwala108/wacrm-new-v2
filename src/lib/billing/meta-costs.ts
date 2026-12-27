import type { SupabaseClient } from '@supabase/supabase-js'

import { zonedDayKey, zonedDayStart } from '@/lib/ai/usage-days'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getPricingAnalytics, verifyPhoneNumber, type PricingPoint } from '@/lib/whatsapp/meta-api'
import { USD_INR } from './prices'
import { chargeKind, indiaRate } from './whatsapp-charges'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Meta corrects the last days, and fills in a day some hours after it ended. */
const AGAIN_DAYS = 7
const SETTLED_MS = 6 * HOUR
const PER_RUN = 5

export interface MetaCostRow {
  day: string
  kind: string
  free: boolean
  messages: number
  cost_inr: number | null
}

/** Meta's points added up per day and kind. A point without a cost (a partner pays Meta) gets the list price. */
export function costRows(points: PricingPoint[], currency: string | undefined, zone: string): MetaCostRow[] {
  const rate = currency === 'INR' ? 1 : currency === 'USD' ? USD_INR : null
  const rows = new Map<string, MetaCostRow>()
  for (const p of points) {
    if (!p.volume) continue
    const kind = chargeKind(p.pricing_category, p.pricing_type)
    const free = p.pricing_type !== 'REGULAR'
    const price = p.country === 'IN' ? indiaRate(p.pricing_category, p.pricing_type) : null
    const cost = free ? 0 : p.cost !== undefined && rate !== null ? p.cost * rate : price === null ? null : price * p.volume
    // The middle of Meta's day, so that its own midnight does not matter.
    const day = zonedDayKey(new Date(p.start * 1000 + DAY / 2), zone)
    const key = `${day} ${kind} ${free}`
    const row = rows.get(key) ?? { day, kind, free, messages: 0, cost_inr: 0 }
    row.messages += p.volume
    row.cost_inr = row.cost_inr === null || cost === null ? null : row.cost_inr + cost
    rows.set(key, row)
  }
  return [...rows.values()]
}

interface Config {
  id: string
  account_id: string
  phone_number_id: string
  waba_id: string
  access_token: string
  costs_synced_at: string | null
}

async function syncOne(db: SupabaseClient, config: Config): Promise<void> {
  // First, so that a number that fails is tried once a day and not every 5 minutes.
  const { error: marked } = await db.from('whatsapp_config').update({ costs_checked_at: new Date().toISOString() }).eq('id', config.id)
  if (marked) throw new Error(marked.message)

  const { data: zone, error } = await db.rpc('spend_zone', { p_account: config.account_id })
  if (error) throw new Error(error.message)
  const accessToken = decrypt(config.access_token)
  const { display_phone_number: phone } = await verifyPhoneNumber({ phoneNumberId: config.phone_number_id, accessToken })
  // Only days that are over: today is counted from the delivery reports.
  const end = zonedDayStart(zonedDayKey(new Date(Date.now() - SETTLED_MS), zone), zone).getTime()
  const start = end - (config.costs_synced_at ? AGAIN_DAYS : 364) * DAY
  const { points, currency } = await getPricingAnalytics({
    wabaId: config.waba_id,
    accessToken,
    // Other numbers of the same WhatsApp account are not this client's.
    phone: phone.replace(/\D/g, ''),
    start: Math.floor(start / 1000),
    end: Math.floor(end / 1000),
  })
  // Where Meta's midnight is another one, the first and last of its days are cut short.
  const whole = points.filter((p) => p.start * 1000 >= start && p.start * 1000 + DAY <= end)
  const rows = costRows(whole, currency, zone)
  if (rows.length) {
    const { error: failed } = await db.from('whatsapp_meta_costs')
      .upsert(rows.map((r) => ({ ...r, account_id: config.account_id })), { onConflict: 'account_id,day,kind,free' })
    if (failed) throw new Error(failed.message)
  }
  const { error: saved } = await db.from('whatsapp_config').update({ costs_synced_at: new Date().toISOString() }).eq('id', config.id)
  if (saved) throw new Error(saved.message)
}

/** Once a day per number: what Meta itself says the messages cost. */
export async function syncMetaCosts(db: SupabaseClient): Promise<void> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, account_id, phone_number_id, waba_id, access_token, costs_synced_at, accounts!inner(disabled_at)')
    .eq('status', 'connected')
    .not('waba_id', 'is', null)
    .is('accounts.disabled_at', null)
    .or(`costs_checked_at.is.null,costs_checked_at.lt.${new Date(Date.now() - DAY).toISOString()}`)
    .limit(PER_RUN)
  if (error) return console.error('[billing] numbers:', error.message)
  const done = await Promise.allSettled((data as unknown as Config[]).map((config) => syncOne(db, config)))
  for (const d of done) if (d.status === 'rejected') console.error('[billing] Meta costs failed for one number:', d.reason)
}
