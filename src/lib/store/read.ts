import { isId, isWhole } from './api'
import type { Wanted } from './orders'
import type { Address } from './types'

const MAX_PAISE = 10_000_000_000
const word = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

export function readTypedAddress(v: unknown): Address | null {
  if (!v || typeof v !== 'object') return null
  const a = v as Record<string, unknown>
  const address: Address = {
    name: word(a.name, 200), phone: word(a.phone, 20), address_line1: word(a.address_line1, 100), address_line2: word(a.address_line2, 100),
    city: word(a.city, 100), state: word(a.state, 100), postal_code: word(a.postal_code, 6),
  }
  return address.name && address.address_line1 && address.city && address.state && /^\d{6}$/.test(address.postal_code) ? address : null
}

export interface OrderForm {
  lines: Wanted[]
  discount: number
  delivery: number | undefined
  note: string
  address: Address | null
}

/** An order as the form sends it; null when something is wrong in it. */
export function readForm(body: unknown): OrderForm | null {
  const b = body as Record<string, unknown> | null
  if (!b || !Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > 50) return null
  const lines: Wanted[] = []
  for (const l of b.lines as Record<string, unknown>[]) {
    if (!isId(l?.item_id) || !isWhole(l.quantity, 1, 9999)) return null
    if (l.price_paise != null && !isWhole(l.price_paise, 0, MAX_PAISE)) return null
    lines.push({ item_id: l.item_id, option_id: typeof l.option_id === 'string' ? l.option_id : null, quantity: l.quantity, price_paise: (l.price_paise as number | null) ?? null })
  }
  if (!isWhole(b.discount_paise ?? 0, 0, MAX_PAISE) || (b.delivery_paise != null && !isWhole(b.delivery_paise, 0, 10_000_000))) return null
  const address = b.address ? readTypedAddress(b.address) : null
  if (b.address && !address) return null
  return { lines, discount: (b.discount_paise as number | undefined) ?? 0, delivery: (b.delivery_paise as number | null) ?? undefined, note: word(b.note, 1000), address }
}
