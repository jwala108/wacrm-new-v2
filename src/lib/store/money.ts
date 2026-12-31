import type { OrderLine, StoreItem, StoreOrder, Sums } from './types'

// All of it in whole paise. Rupees with a decimal point are only for reading and typing.

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions)
export const rupees = (paise: number) => INR.format(paise / 100)

/** "1,499.50" to 149950; null when it is not a price. */
export function toPaise(text: string | number): number | null {
  const clean = String(text).replace(/[₹,\s]/g, '').replace(/^Rs\.?/i, '')
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean)
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null
}

/** Above it UPI does not work, only cards and the bank's page. */
export const UPI_LIMIT_PAISE = 5_00_000_00

type Priced = Pick<StoreItem, 'gst_percent' | 'gst_included'>

/** One line: the price of a piece without GST, and the whole line with it. */
export function lineOf(item: Priced, pricePaise: number, quantity: number): Pick<OrderLine, 'net_paise' | 'total_paise'> {
  const rate = Number(item.gst_percent)
  if (item.gst_included) return { net_paise: Math.round((pricePaise * 100) / (100 + rate)), total_paise: pricePaise * quantity }
  return { net_paise: pricePaise, total_paise: Math.round((pricePaise * quantity * (100 + rate)) / 100) }
}

/**
 * WhatsApp works the bill out again and refuses one that does not add up:
 * subtotal = pieces x price, total = subtotal + tax + delivery - discount.
 * So the tax takes up the odd paise.
 */
export function sumsOf(lines: Pick<OrderLine, 'net_paise' | 'total_paise' | 'quantity'>[], delivery = 0, discount = 0): Sums {
  const withTax = lines.reduce((sum, l) => sum + l.total_paise, 0)
  let subtotal = lines.reduce((sum, l) => sum + l.net_paise * l.quantity, 0)
  // Rounding up a price without GST many times can pass the full price by a few paise.
  if (subtotal > withTax) {
    for (const l of lines) if (l.net_paise * l.quantity > l.total_paise) l.net_paise = Math.floor(l.total_paise / l.quantity)
    subtotal = lines.reduce((sum, l) => sum + l.net_paise * l.quantity, 0)
  }
  const cut = Math.min(Math.max(discount, 0), withTax + delivery)
  return { subtotal_paise: subtotal, tax_paise: withTax - subtotal, delivery_paise: delivery, discount_paise: cut, total_paise: withTax + delivery - cut }
}

export type PayState = 'due' | 'part' | 'checking' | 'paid' | 'extra' | 'refund_due' | 'refunding' | 'refunded' | 'part_refunded' | 'none'

type Money = Pick<StoreOrder, 'status' | 'total_paise' | 'paid_paise' | 'refunded_paise' | 'refunding_paise' | 'refund_failed' | 'bill_status'>

/** What is still to be paid. */
export const dueOf = (o: Pick<Money, 'status' | 'total_paise' | 'paid_paise'>) => (o.status === 'cancelled' ? 0 : Math.max(0, o.total_paise - o.paid_paise))

/** What the customer paid too much and has not been promised back yet. */
export const owedOf = (o: Money) => Math.max(0, o.paid_paise - o.refunded_paise - o.refunding_paise - (o.status === 'cancelled' ? 0 : o.total_paise))

export function payState(o: Money): PayState {
  if (o.refund_failed) return 'refund_due'
  if (owedOf(o) > 0) return o.status === 'cancelled' ? 'refund_due' : 'extra'
  if (o.refunding_paise > 0) return 'refunding'
  if (o.paid_paise > 0 && o.refunded_paise >= o.paid_paise) return 'refunded'
  if (o.status === 'cancelled') return 'none'
  if (dueOf(o) > 0) return o.bill_status === 'checking' ? 'checking' : o.paid_paise > 0 ? 'part' : 'due'
  return o.paid_paise - o.refunded_paise < o.total_paise ? 'part_refunded' : 'paid'
}
