import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { StoreError } from './errors'
import { orderOnce } from './inbound'
import { sendItems } from './items'
import type { ShopMarkers } from './markers'
import { dueOf, payState, rupees } from './money'
import { allItems, storeOf } from './orders'
import { itemsText } from './text'
import type { StoreItem, StoreOrder, StoreSettings } from './types'

// What the AI agent knows of Store and may do there: read the list, send an
// item, and start an order at the list's price. Money it can only ask for by
// that bill; it never says that something is paid, or gives anything back.

/** More than this do not fit in every reply; then those the chat is about. */
const LISTED = 40

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])

/** The items this chat may be about, each with the short code the agent calls it by. */
export function listed(items: StoreItem[], query: string): StoreItem[] {
  const on = items.filter((i) => i.is_on)
  if (on.length <= LISTED) return on
  const asked = words(query)
  const hits = (i: StoreItem) => [...words(`${i.name} ${i.description}`)].filter((w) => asked.has(w)).length
  return on.map((i) => ({ i, n: hits(i) })).sort((a, b) => b.n - a.n).slice(0, LISTED).map((x) => x.i)
}

const gstText = (i: StoreItem) => (Number(i.gst_percent) > 0 ? (i.gst_included ? 'GST included' : `plus ${Number(i.gst_percent)}% GST`) : '')

export function listText(items: StoreItem[], all: number): string {
  if (items.length === 0) return ''
  const lines = items.map((i, n) => [
    `- P${n + 1}: ${i.name}, ${[rupees(i.price_paise), gstText(i)].filter(Boolean).join(' ')}${i.in_stock ? '' : ', out of stock'}`,
    i.options.length ? `  Options: ${i.options.map((o, k) => `P${n + 1}.${k + 1} ${o.name}${o.price_paise ? ` ${rupees(o.price_paise)}` : ''}${o.in_stock ? '' : ' (out of stock)'}`).join(', ')}` : '',
    i.description ? `  ${i.description.replace(/\s+/g, ' ')}` : '',
    i.documents.length ? `  Documents needed: ${i.documents.join(', ')}` : '',
  ].filter(Boolean).join('\n'))
  return [
    '## Price list of the business',
    'These are the right prices of today. Where another part says another price for the same thing, this one counts. The codes (P1) are only for you: never write one to the customer.',
    ...(all > items.length ? [`The list has ${all} items; these fit the chat best. For anything else, ask what they are looking for.`] : []),
    ...lines,
  ].join('\n')
}

/** The knowledge base with the price list behind it. Never throws. */
export async function withPriceList(accountId: string, knowledge: string, query: string): Promise<{ text: string; items: StoreItem[]; store: StoreSettings | null }> {
  try {
    const db = supabaseAdmin()
    const store = await storeOf(db, accountId)
    if (!store) return { text: knowledge, items: [], store: null }
    const all = (await allItems(db, accountId)).filter((i) => i.is_on)
    const items = listed(all, query)
    return { text: [knowledge, listText(items, all.length)].filter((x) => x.trim()).join('\n\n'), items, store }
  } catch (err) {
    console.error('[store] price list for the AI failed:', err instanceof Error ? err.message : err)
    return { text: knowledge, items: [], store: null }
  }
}

/** How the agent sells. Only where it answers customers by itself. */
export function sellingRules(store: StoreSettings, items: StoreItem[]): string {
  if (items.length === 0) return ''
  return [
    'Selling. The business has a price list, see above. Two more control markers are there for it, each on a new last line; the customer never sees them.',
    '1. [[SEND_ITEM: P1]] sends that item with its photo, price and an "Order" button. Use it when the customer asks about one item of the list and has not been sent it in this chat. Several: [[SEND_ITEM: P1, P4]], 3 at most.',
    ...(store.ai_sells
      ? [
          `2. [[ORDER: P1 x 1]], or with an option [[ORDER: P1.2 x 1]], makes the order${store.payment_on ? ' and sends the bill, or first asks for the address' : ''}. Use it only when the customer has clearly said that they want to buy exactly that, and how many. Never for a question or a maybe. Where an item has options, ask which one first. In the same reply, say in one short sentence what comes next.`,
        ]
      : ['2. You cannot make an order. When they want to buy, send the item: its "Order" button makes it.']),
    'Only the price of the list counts. Never offer or agree to another price or a discount; when they ask for one, pass the chat to the team.',
    'Never say that a payment has come in or that a refund is made or promised; what the CRM knows about their orders stands above. When they say they have paid but it is not there yet, say that it is being checked. For a refund, a cancelled order or a complaint, pass the chat to the team.',
    'Never ask for a document, or for the number of an Aadhaar card, PAN card, bank account or payment card in this chat. The business sends a safe link for documents.',
  ].join('\n')
}

/** Does what the markers of a reply ask for. Never throws; what goes wrong is shown to the team. */
export async function doShop(
  db: SupabaseClient, store: StoreSettings, items: StoreItem[], shop: ShopMarkers, contactId: string, key: string,
): Promise<void> {
  const of = (code: string) => {
    const [n, k] = code.split('.').map(Number)
    const item = items[n - 1]
    return item?.in_stock ? { item, optionId: k ? item.options[k - 1]?.id ?? null : null } : null
  }
  try {
    // One order for each reply: a second marker is more likely a mistake than a wish.
    const wanted = store.ai_sells ? shop.order[0] : undefined
    const hit = wanted && of(wanted.code)
    if (wanted && hit && wanted.quantity >= 1) {
      await orderOnce(db, store, contactId, { itemId: hit.item.id, optionId: hit.optionId, quantity: wanted.quantity }, 'ai', key)
      return
    }
    const send = [...new Set(shop.send)].flatMap((code) => of(code)?.item ?? []).slice(0, 3)
    if (send.length) await sendItems(db, store, contactId, send, true)
  } catch (err) {
    console.error('[store] the AI could not sell:', err instanceof Error ? err.message : err)
    const { error } = await db.rpc('raise_need', {
      p_contact_id: contactId, p_reason: 'order_check', p_detail: `The AI agent could not finish an order${err instanceof StoreError ? ` (${err.code})` : ''}`,
    })
    if (error) console.error('[store] raise_need failed:', error.message)
  }
}

const PAY_WORDS: Record<ReturnType<typeof payState>, (o: StoreOrder) => string> = {
  due: (o) => `not paid, ${rupees(dueOf(o))} due`,
  part: (o) => `partly paid, ${rupees(dueOf(o))} still due`,
  checking: () => 'a payment is being checked by the bank',
  paid: () => 'paid in full',
  extra: () => 'paid more than the total; the team will look at it',
  refund_due: () => 'money is to be given back; the team is on it',
  refunding: () => 'a refund is on its way',
  refunded: () => 'refunded',
  part_refunded: () => 'paid, and partly refunded',
  none: () => 'nothing paid',
}

/** How the last orders of a customer stand, for the prompt. Best-effort. */
export async function ordersText(db: SupabaseClient, accountId: string, contactId: string): Promise<string> {
  const { data, error } = await db.from('store_orders')
    .select('*, step:store_steps(name), lines:store_order_items(name, quantity), documents:store_documents(name, status)')
    .eq('account_id', accountId).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(5)
  if (error || !data?.length) return ''
  const rows = data as unknown as (StoreOrder & { step: { name: string } | null; lines: { name: string; quantity: number }[]; documents: { name: string; status: string }[] })[]
  return [
    'Their orders, newest first. When they ask about one, tell them how it stands:',
    ...rows.map((o) => {
      const missing = o.documents.filter((d) => d.status === 'missing' || d.status === 'again').map((d) => d.name)
      return `- #${o.number}: ${itemsText(o.lines)}, ${rupees(o.total_paise)}. ${o.status === 'cancelled' ? 'Cancelled' : `Step: ${o.step?.name ?? 'open'}`}. Payment: ${PAY_WORDS[payState(o)](o)}.${
        o.status === 'open' && missing.length ? ` Documents still missing: ${missing.join(', ')} (they send them with the link we sent).` : ''}`
    }),
  ].join('\n')
}

