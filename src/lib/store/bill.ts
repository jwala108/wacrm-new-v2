import { UPI_LIMIT_PAISE } from './money'
import { itemsText } from './text'
import type { Address, ItemKind, OrderLine, Seller, StoreBill, StoreOrder } from './types'

// The bill in WhatsApp ("Review and pay") and what Meta says about it.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/pg

const amount = (paise: number) => ({ value: paise, offset: 100 })
/** Meta counts letters; a cut name is better than a refused bill. */
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export const sellerComplete = (s: Seller) => Boolean(s.name && s.address_line1 && s.city && s.zone_code && /^\d{6}$/.test(s.postal_code ?? ''))
export const addressComplete = (a: Address | null): a is Address =>
  Boolean(a?.name && a.address_line1 && a.city && a.state && /^\d{6}$/.test(a.postal_code ?? ''))

export function billMessage(
  order: Pick<StoreOrder, 'number' | 'kind' | 'address' | 'subtotal_paise' | 'tax_paise' | 'delivery_paise' | 'discount_paise' | 'total_paise'>,
  lines: OrderLine[],
  bill: Pick<StoreBill, 'reference_id' | 'amount_paise' | 'configuration' | 'expires_at'>,
  seller: Seller,
  body: string,
): Record<string, unknown> {
  // By law on every line that is not from a Meta catalog.
  const origin = {
    country_of_origin: 'India',
    importer_name: seller.name,
    importer_address: {
      address_line1: seller.address_line1,
      ...(seller.address_line2 ? { address_line2: seller.address_line2 } : {}),
      city: seller.city,
      zone_code: seller.zone_code,
      postal_code: seller.postal_code,
      country_code: 'IN',
    },
  }
  // A part was paid already: the lines would not add up to the rest.
  const rest = bill.amount_paise !== order.total_paise
  const items = rest
    ? [{ name: `Rest of order #${order.number}`, amount: amount(bill.amount_paise), quantity: 1, ...origin }]
    : lines.map((l) => ({ name: cut(l.name, 60), amount: amount(l.net_paise), quantity: l.quantity, ...origin }))
  return {
    type: 'order_details',
    body: { text: body },
    action: {
      name: 'review_and_pay',
      parameters: {
        reference_id: bill.reference_id,
        type: order.kind === 'product' ? 'physical-goods' : 'digital-goods',
        ...(order.kind === 'product' && order.address ? { beneficiaries: [beneficiary(order.address)] } : {}),
        currency: 'INR',
        total_amount: amount(bill.amount_paise),
        payment_settings: [
          {
            type: 'payment_gateway',
            payment_gateway: {
              type: 'razorpay',
              configuration_name: bill.configuration,
              ...(bill.amount_paise > UPI_LIMIT_PAISE ? { enabled_payment_options: ['web'] } : {}),
              razorpay: { receipt: bill.reference_id, notes: { order: String(order.number) } },
            },
          },
        ],
        order: {
          status: 'pending',
          expiration: { timestamp: String(Math.floor(Date.parse(bill.expires_at) / 1000)), description: 'This bill has run out. Ask us for a new one.' },
          items,
          subtotal: amount(rest ? bill.amount_paise : order.subtotal_paise),
          tax: { ...amount(rest ? 0 : order.tax_paise), description: 'GST' },
          ...(!rest && order.delivery_paise > 0 ? { shipping: { ...amount(order.delivery_paise), description: 'Delivery' } } : {}),
          ...(!rest && order.discount_paise > 0 ? { discount: { ...amount(order.discount_paise), description: 'Discount' } } : {}),
        },
      },
    },
  }
}

function beneficiary(a: Address) {
  return {
    name: cut(a.name, 200),
    address_line1: cut(a.address_line1, 100),
    ...(a.address_line2 ? { address_line2: cut(a.address_line2, 100) } : {}),
    city: a.city,
    state: a.state,
    country: 'India',
    postal_code: a.postal_code,
  }
}

export const billText = (number: number, lines: OrderLine[]) => cut(`Order #${number}: ${itemsText(lines)}`, 1000)

export function statusMessage(referenceId: string, status: 'processing' | 'shipped' | 'completed' | 'canceled', body: string): Record<string, unknown> {
  return {
    type: 'order_status',
    body: { text: cut(body, 1024) },
    action: { name: 'review_order', parameters: { reference_id: referenceId, order: { status } } },
  }
}

/** Its reply comes back as nfm_reply. Works only for numbers in India. */
export function addressMessage(number: number, name: string | null, phone: string | null): Record<string, unknown> {
  return {
    type: 'address_message',
    body: { text: `Where should we send order #${number}? Please fill in your address.` },
    action: {
      name: 'address_message',
      parameters: { country: 'IN', values: { ...(name ? { name } : {}), ...(phone ? { phone_number: phone } : {}) } },
    },
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** The filled address, or null when something a parcel needs is not in it. */
export function readAddress(responseJson: string): Address | null {
  let v: Record<string, unknown>
  try {
    v = (JSON.parse(responseJson) as { values?: Record<string, unknown> }).values ?? {}
  } catch {
    return null
  }
  const line1 = [v.house_number, v.floor_number && `Floor ${text(v.floor_number)}`, v.tower_number && `Tower ${text(v.tower_number)}`, v.building_name, v.address]
    .map(text).filter(Boolean).join(', ')
  const address: Address = {
    name: text(v.name).slice(0, 200),
    phone: text(v.phone_number).slice(0, 20),
    address_line1: line1.slice(0, 100),
    // What did not fit on the first line is not lost.
    address_line2: [line1.slice(100), text(v.landmark_area)].filter(Boolean).join(', ').slice(0, 100),
    city: text(v.city).slice(0, 100),
    state: text(v.state).slice(0, 100),
    postal_code: text(v.in_pin_code),
  }
  return addressComplete(address) ? address : null
}

/** What sync_store_bill() (migration 202) wants to know. */
export interface Seen {
  found: boolean
  captured: boolean
  checking: boolean
  amount_paise?: number
  transaction_id?: string
  method?: string
  problem?: string
  refunds: { id: string; amount_paise: number; status: 'pending' | 'done' | 'failed' }[]
}

interface MetaAmount { value?: number | string; offset?: number | string }
interface MetaPayment {
  status?: string
  reference_id?: string
  currency?: string
  amount?: MetaAmount
  transactions?: {
    id?: string
    pg_transaction_id?: string
    status?: string
    amount?: MetaAmount
    method?: { type?: string }
    error?: { code?: string; reason?: string }
    refunds?: { id?: string; amount?: MetaAmount; status?: string }[]
  }[]
}

const paise = (a: MetaAmount | undefined) => Math.round((Number(a?.value) * 100) / Number(a?.offset ?? 100))
const REFUND: Record<string, 'pending' | 'done' | 'failed'> = { pending: 'pending', success: 'done', completed: 'done', failed: 'failed' }

/** Meta's answer to a payment lookup, in our words. */
export function readLookup(data: unknown, referenceId: string): Seen {
  const payment = (data as { payments?: MetaPayment[] } | null)?.payments?.find((p) => p.reference_id === referenceId)
  if (!payment) return { found: false, captured: false, checking: false, refunds: [] }
  const all = payment.transactions ?? []
  const good = all.find((t) => t.status === 'success')
  const amountPaise = paise(good?.amount ?? payment.amount)
  const id = good?.pg_transaction_id ?? good?.id
  // Money counts only with an id, in rupees, and as a real sum.
  if (payment.status === 'captured' && good && id && amountPaise > 0 && (payment.currency ?? 'INR') === 'INR') {
    return {
      found: true,
      captured: true,
      checking: false,
      amount_paise: amountPaise,
      transaction_id: id,
      method: good.method?.type ?? 'online',
      refunds: (good.refunds ?? []).flatMap((r) => {
        const value = paise(r.amount)
        return r.id && value > 0 ? [{ id: r.id, amount_paise: value, status: REFUND[r.status ?? ''] ?? 'pending' }] : []
      }),
    }
  }
  const last = all.at(-1)
  return { found: true, captured: false, checking: all.some((t) => t.status === 'pending'), problem: last?.error?.reason ?? last?.error?.code, refunds: [] }
}

export const itemKindOf = (lines: { kind: ItemKind }[]): ItemKind => (lines.some((l) => l.kind === 'product') ? 'product' : 'service')
