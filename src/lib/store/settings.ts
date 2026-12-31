import type { Seller, StoreKind, StoreSettings, StoreStep } from './types'

type Editable = Omit<StoreSettings, 'account_id' | 'feed_token' | 'payment_problem' | 'is_on'>
export type StepInput = Omit<StoreStep, 'id' | 'position'> & { id?: string }

const PIN = /^\d{6}$/
const days = (v: unknown, few: number) =>
  Array.isArray(v) && v.length <= few && v.every((d) => Number.isInteger(d) && d >= 1 && d <= 60) ? [...new Set(v as number[])].sort((a, b) => a - b) : null

export const isStoreKind = (v: unknown): v is StoreKind => v === 'services' || v === 'products' || v === 'both'

/** The settings that were sent, or null when one of them is wrong. */
export function readSettings(body: unknown): Partial<Editable> | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const out: Partial<Editable> = {}
  if ('kind' in b) {
    if (!isStoreKind(b.kind)) return null
    out.kind = b.kind
  }
  for (const key of ['documents_on', 'payment_on', 'ai_sells'] as const) {
    if (!(key in b)) continue
    if (typeof b[key] !== 'boolean') return null
    out[key] = b[key]
  }
  if ('configuration' in b) {
    const name = String(b.configuration ?? '').trim()
    if (name.length > 60) return null
    out.configuration = name || null
  }
  if ('catalog_id' in b) {
    const id = String(b.catalog_id ?? '').trim()
    if (id && !/^\d{5,30}$/.test(id)) return null
    out.catalog_id = id || null
  }
  if ('delivery_paise' in b) {
    if (!Number.isInteger(b.delivery_paise) || (b.delivery_paise as number) < 0 || (b.delivery_paise as number) > 10_000_000) return null
    out.delivery_paise = b.delivery_paise as number
  }
  if ('delete_after_days' in b) {
    if (!Number.isInteger(b.delete_after_days) || (b.delete_after_days as number) < 0 || (b.delete_after_days as number) > 3650) return null
    out.delete_after_days = b.delete_after_days as number
  }
  for (const key of ['pay_days', 'document_days'] as const) {
    if (!(key in b)) continue
    const list = days(b[key], 5)
    if (!list) return null
    out[key] = list
  }
  if ('seller' in b) {
    const s = (b.seller ?? {}) as Record<string, unknown>
    const seller: Seller = {}
    for (const key of ['name', 'address_line1', 'address_line2', 'city', 'zone_code', 'postal_code'] as const) {
      const value = String(s[key] ?? '').trim()
      if (value.length > 100) return null
      if (value) seller[key] = value
    }
    if ((seller.zone_code && !/^[A-Z]{2}$/.test(seller.zone_code)) || (seller.postal_code && !PIN.test(seller.postal_code))) return null
    out.seller = seller
  }
  return out
}

/** The steps of one kind, in order. Exactly the last ones may end the order; at least one does. */
export function readSteps(body: unknown, kind: StoreStep['kind']): StepInput[] | null {
  if (!Array.isArray(body) || body.length < 2 || body.length > 12) return null
  const steps: StepInput[] = []
  for (const raw of body as Record<string, unknown>[]) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : ''
    const message = typeof raw?.message === 'string' ? raw.message.trim() : ''
    if (!name || name.length > 40 || message.length > 700) return null
    if (!['processing', 'shipped', 'completed'].includes(raw.wa_status as string)) return null
    steps.push({
      ...(typeof raw.id === 'string' && /^[0-9a-f-]{36}$/.test(raw.id) ? { id: raw.id } : {}),
      kind, name, message, message_on: raw.message_on !== false, wa_status: raw.wa_status as StoreStep['wa_status'],
      asks_documents: raw.asks_documents === true, is_done: raw.is_done === true,
    })
  }
  // An order starts on the first, so that one cannot be the end.
  if (steps[0].is_done || !steps.some((s) => s.is_done) || steps.filter((s) => s.asks_documents).length > 1) return null
  return steps
}
