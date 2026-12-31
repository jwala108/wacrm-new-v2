export type ItemKind = 'service' | 'product'
export type StoreKind = 'services' | 'products' | 'both'

export interface ItemOption {
  id: string
  name: string
  /** null: the price of the item. */
  price_paise: number | null
  in_stock: boolean
}

export interface StoreItem {
  id: string
  account_id: string
  kind: ItemKind
  name: string
  price_paise: number
  gst_percent: number
  gst_included: boolean
  description: string
  photo_url: string | null
  options: ItemOption[]
  in_stock: boolean
  is_on: boolean
  documents: string[]
  sku: string | null
}

export interface Seller {
  name?: string
  address_line1?: string
  address_line2?: string
  city?: string
  /** Two letters of the state, as Meta wants it. */
  zone_code?: string
  postal_code?: string
}

export interface StoreSettings {
  account_id: string
  kind: StoreKind
  is_on: boolean
  documents_on: boolean
  payment_on: boolean
  configuration: string | null
  payment_problem: string | null
  seller: Seller
  delivery_paise: number
  pay_days: number[]
  document_days: number[]
  delete_after_days: number
  ai_sells: boolean
  catalog_id: string | null
  feed_token: string
}

export interface StoreStep {
  id: string
  kind: ItemKind
  name: string
  position: number
  message_on: boolean
  message: string
  wa_status: 'processing' | 'shipped' | 'completed'
  asks_documents: boolean
  is_done: boolean
}

export interface Address {
  name: string
  phone?: string
  address_line1: string
  address_line2?: string
  city: string
  state: string
  postal_code: string
}

/** What was ordered, as it was on that day. */
export interface OrderLine {
  item_id: string | null
  option_id: string | null
  name: string
  quantity: number
  /** One piece without GST. */
  net_paise: number
  /** The whole line with it. */
  total_paise: number
  gst_percent: number
}

export interface Sums {
  subtotal_paise: number
  tax_paise: number
  delivery_paise: number
  discount_paise: number
  total_paise: number
}

export interface StoreOrder extends Sums {
  id: string
  account_id: string
  number: number
  contact_id: string | null
  customer: { name: string | null; phone: string | null }
  kind: ItemKind
  step_id: string | null
  status: 'open' | 'done' | 'cancelled'
  paid_paise: number
  refunded_paise: number
  refunding_paise: number
  refund_failed: boolean
  bill_status: BillStatus | null
  address: Address | null
  address_wamid: string | null
  note: string
  problem: string | null
  source: 'team' | 'chat' | 'cart' | 'ai'
  created_at: string
  ended_at: string | null
}

export type BillStatus = 'sending' | 'open' | 'checking' | 'paid' | 'cancelled' | 'expired' | 'failed'

export interface StoreBill {
  id: string
  order_id: string
  account_id: string
  reference_id: string
  configuration: string
  phone_number_id: string
  amount_paise: number
  status: BillStatus
  wamid: string | null
  problem: string | null
  expires_at: string
  created_at: string
}

export interface StorePayment {
  id: string
  bill_id: string | null
  method: string
  amount_paise: number
  note: string
  taken_by: string | null
  created_at: string
}

export interface StoreRefund {
  id: string
  payment_id: string
  amount_paise: number
  status: 'pending' | 'done' | 'failed' | 'closed'
  by_hand: boolean
  problem: string | null
  created_at: string
}

export interface StoreDocument {
  id: string
  order_id: string
  name: string
  status: 'missing' | 'received' | 'ok' | 'again'
  reason: string | null
}

/** A bill that can still be paid. Only one at a time for an order. */
export const billIsOut = (status: BillStatus | null) => status === 'sending' || status === 'open' || status === 'checking'
