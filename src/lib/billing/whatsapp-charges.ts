import type { SupabaseClient } from '@supabase/supabase-js'

import { INDIA_RATE } from './prices'

/** What Meta says about the price of a message, in its delivery report. */
export interface MetaPricing {
  billable?: boolean
  type?: string
  category?: string
}

/** Meta's names for a kind of message, in reports and in its daily figures. */
export function chargeKind(category: string | undefined, type: string | undefined): string {
  if (type?.toLowerCase() === 'free_entry_point' || category?.toLowerCase() === 'referral_conversion') return 'ads'
  const name = category?.toLowerCase() ?? ''
  if (name.startsWith('marketing')) return 'marketing'
  if (name.startsWith('authentication')) return 'authentication'
  return name === 'utility' || name === 'service' ? name : 'other'
}

/** Meta's list price in India; its price for codes from abroad is another one. */
export const indiaRate = (category: string | undefined, type: string | undefined): number | null =>
  /international$/i.test(category ?? '') ? null : (INDIA_RATE[chargeKind(category, type)] ?? null)

const isIndia = (phone: string | undefined) => /^91\d{10}$/.test(phone ?? '')

/** Keep what a delivered message cost. Never throws: the status itself matters more. */
export async function recordCharge(
  db: SupabaseClient,
  accountId: string,
  status: { id: string; status: string; timestamp: string; recipient_id?: string; pricing?: MetaPricing },
): Promise<void> {
  const { pricing } = status
  // Meta charges on delivery. "Read" may come without a "delivered" before it.
  if (!pricing || (status.status !== 'delivered' && status.status !== 'read')) return
  const kind = chargeKind(pricing.category, pricing.type)
  const free = pricing.billable === false
  try {
    const { error } = await db.from('whatsapp_charges').upsert(
      {
        account_id: accountId,
        wamid: status.id,
        kind,
        free,
        cost_inr: free ? 0 : isIndia(status.recipient_id) ? indiaRate(pricing.category, pricing.type) : null,
        delivered_at: new Date(Number(status.timestamp) * 1000).toISOString(),
      },
      { onConflict: 'account_id,wamid', ignoreDuplicates: true },
    )
    if (error) console.error('[billing] charge not saved:', error.message)
  } catch (err) {
    console.error('[billing] charge not saved:', err)
  }
}
