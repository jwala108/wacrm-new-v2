import type { SupabaseClient } from '@supabase/supabase-js'

import { readAddress } from './bill'
import { askOption } from './items'
import { toPaise } from './money'
import { goOn, linesFor, makeOrder, need, say, storeOf, type Wanted } from './orders'
import { runSends } from './sends'
import { readTap, retailerId } from './tap'
import { billIsOut, type StoreItem, type StoreOrder, type StoreSettings } from './types'

export interface CartItem {
  product_retailer_id?: string
  quantity?: number | string
  item_price?: number | string
  currency?: string
}

export interface StoreInbound {
  wamid: string
  replyId: string | null
  /** Meta's id of the message it answers. */
  contextId: string | null
  cart: { catalog_id?: string; text?: string; product_items?: CartItem[] } | null
  /** The filled address form. */
  address: string | null
}

/** Buttons under our own Store messages; a flow or the AI must not take them for a wish. */
const OWN_BUTTONS = new Set(['store_bill', 'store_address', 'store_catalog'])

/**
 * Taps on "Order", carts from the catalog, and addresses. True: it was for
 * Store, and no other bot reads it. Never throws.
 */
export async function handleStoreInbound(db: SupabaseClient, accountId: string, contactId: string, message: StoreInbound): Promise<boolean> {
  const tap = readTap(message.replyId)
  if (!tap && !message.cart && !message.address && !OWN_BUTTONS.has(message.replyId ?? '')) return false
  try {
    const store = await storeOf(db, accountId)
    if (!store) return false
    if (tap) await orderOnce(db, store, contactId, { ...tap, quantity: 1 }, 'chat', `wa:${message.wamid}`)
    else if (message.cart) await onCart(message.cart.product_items ?? [], message.cart.text ?? '')
    else if (message.address) return await onAddress(db, accountId, contactId, message.address, message.contextId)

    async function onCart(cart: CartItem[], note: string) {
      const { data } = await db.from('store_items').select('*').eq('account_id', accountId)
      const { wanted, problems } = readCart((data ?? []) as StoreItem[], cart)
      if (wanted.length === 0) {
        await db.rpc('raise_need', { p_contact_id: contactId, p_reason: 'order_check', p_detail: `A cart came in, but ${problems.join(', ') || 'it is empty'}` })
        await say(db, accountId, contactId, 'Thank you for your order. Our team will confirm it here.')
        return
      }
      await start(db, store!, contactId, await linesFor(db, accountId, wanted), 'cart', `wa:${message.wamid}`, { note: note.slice(0, 1000), ...(problems.length ? { problem: problems.join(', ').slice(0, 300) } : {}) })
    }
  } catch (err) {
    console.error('[store] inbound failed:', err instanceof Error ? err.message : err)
    const { error } = await db.rpc('raise_need', { p_contact_id: contactId, p_reason: 'order_check', p_detail: 'An order from the chat did not go through' })
    if (error) console.error('[store] raise_need failed:', error.message)
  }
  return true
}

async function start(
  db: SupabaseClient, store: StoreSettings, contactId: string, lines: Awaited<ReturnType<typeof linesFor>>, source: 'chat' | 'cart' | 'ai', key: string,
  more: { problem?: string; note?: string } = {},
) {
  const address = lines.some((l) => l.kind === 'product') ? await lastAddress(db, contactId) : null
  const order = await makeOrder(db, store, contactId, lines, { source, sourceKey: key, address, ...more })
  await goOn(db, store, order.id)
  if (order.problem) await say(db, store.account_id, contactId, `Thank you. Your order #${order.number} is with our team, who will confirm it here.`)
  await runSends(db, order.id)
}

/** "I want this one", by the button or through the AI agent: asks for the size, goes on with the order that is open, or makes one. */
export async function orderOnce(
  db: SupabaseClient, store: StoreSettings, contactId: string, want: { itemId: string; optionId: string | null; quantity: number }, source: 'chat' | 'ai', key: string,
): Promise<void> {
  const accountId = store.account_id
  const { data } = await db.from('store_items').select('*').eq('account_id', accountId).eq('id', want.itemId).maybeSingle()
  const item = data as StoreItem | null
  const options = item?.options.filter((o) => o.in_stock) ?? []
  if (!item || !item.is_on || !item.in_stock || (item.options.length > 0 && (options.length === 0 || (want.optionId && !options.some((o) => o.id === want.optionId))))) {
    await say(db, accountId, contactId, 'Sorry, this is not available right now. We will help you here in a moment.')
    const { error } = await db.rpc('raise_need', { p_contact_id: contactId, p_reason: 'order_check', p_detail: `They want ${item?.name ?? 'an item'}, which is not on sale` })
    if (error) console.error('[store] raise_need failed:', error.message)
    return
  }
  if (item.options.length > 0 && !want.optionId) return askOption(db, accountId, contactId, item)
  const same = await openOrderWith(db, contactId, want)
  if (!same) return start(db, store, contactId, await linesFor(db, accountId, [{ item_id: item.id, option_id: want.optionId, quantity: want.quantity }]), source, key)
  // Tapped twice, or came back: the same order, with a bill that can be paid.
  if (billIsOut(same.bill_status)) await say(db, accountId, contactId, `Your order #${same.number} for this is open already. You can pay it with the bill above.`)
  else {
    await goOn(db, store, same.id)
    await runSends(db, same.id)
  }
}

/** A cart in our own list's words. The price is always ours; another one in the catalog is a problem to look at. */
export function readCart(items: StoreItem[], cart: CartItem[]): { wanted: Wanted[]; problems: string[] } {
  const known = new Map<string, { item: StoreItem; option: StoreItem['options'][number] | null }>()
  for (const item of items) {
    known.set(retailerId(item), { item, option: null })
    for (const option of item.options) known.set(retailerId(item, option.id), { item, option })
  }
  const wanted: Wanted[] = []
  const problems: string[] = []
  for (const line of cart) {
    const hit = known.get(line.product_retailer_id ?? '')
    const quantity = Number(line.quantity)
    if (!hit || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
      problems.push(`${line.product_retailer_id ?? 'an item'} is not in the list`)
      continue
    }
    const { item, option } = hit
    if (!item.is_on || !item.in_stock || (item.options.length > 0 && !option?.in_stock)) {
      problems.push(`${item.name} is not on sale`)
      continue
    }
    const ours = option?.price_paise ?? item.price_paise
    const theirs = toPaise(Number(line.item_price).toFixed(2))
    if (theirs !== ours) problems.push(`the catalog has another price for ${item.name}`)
    wanted.push({ item_id: item.id, option_id: option?.id ?? null, quantity })
  }
  return { wanted, problems }
}

async function openOrderWith(db: SupabaseClient, contactId: string, want: { itemId: string; optionId: string | null; quantity: number }): Promise<StoreOrder | null> {
  const { data } = await db.from('store_orders').select('*, lines:store_order_items!inner(item_id, option_id, quantity)')
    .eq('contact_id', contactId).eq('status', 'open').eq('paid_paise', 0).in('source', ['chat', 'ai']).eq('lines.item_id', want.itemId)
    .gt('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString()).order('created_at', { ascending: false }).limit(5)
  return ((data ?? []) as (StoreOrder & { lines: { option_id: string | null; quantity: number }[] })[])
    .find((o) => o.lines.some((l) => l.option_id === want.optionId && l.quantity === want.quantity)) ?? null
}

/** Where the last parcel went. The bill shows it, so a wrong one is seen before paying. */
async function lastAddress(db: SupabaseClient, contactId: string) {
  const { data } = await db.from('store_orders').select('address').eq('contact_id', contactId).not('address', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return (data as Pick<StoreOrder, 'address'> | null)?.address ?? null
}

async function onAddress(db: SupabaseClient, accountId: string, contactId: string, json: string, contextId: string | null): Promise<boolean> {
  const store = await storeOf(db, accountId)
  const { data } = await db.from('store_orders').select('*').eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'open')
    .is('address', null).not('address_wamid', 'is', null).order('created_at', { ascending: false }).limit(20)
  const waiting = (data ?? []) as (StoreOrder & { address_wamid: string })[]
  // Asked twice, and they filled in the first form: it is for the order that waits.
  const order = waiting.find((o) => o.address_wamid === contextId) ?? waiting[0]
  if (!store || !order) return false
  const address = readAddress(json)
  if (!address) {
    await need(db, order, 'order_check', 'the address is not complete')
    return true
  }
  const { error } = await db.from('store_orders').update({ address }).eq('id', order.id)
  if (error) throw new Error(error.message)
  await db.from('store_events').insert({ order_id: order.id, kind: 'address' })
  await goOn(db, store, order.id)
  await runSends(db, order.id)
  return true
}

/** A message of Store that did not arrive: a bill nobody can pay, or an address form an old WhatsApp cannot show. */
export async function storeMessageFailed(db: SupabaseClient, accountId: string, wamid: string, problem: string): Promise<void> {
  const [{ data: bill }, { data: order }] = await Promise.all([
    db.from('store_bills').select('id, order:store_orders(contact_id, number)').eq('account_id', accountId).eq('wamid', wamid).in('status', ['open', 'checking']).maybeSingle(),
    db.from('store_orders').select('contact_id, number').eq('account_id', accountId).eq('address_wamid', wamid).is('address', null).maybeSingle(),
  ])
  if (bill) {
    await db.rpc('end_store_bill', { p_bill: bill.id, p_status: 'failed', p_problem: problem, p_actor: null })
    await need(db, bill.order as unknown as Pick<StoreOrder, 'contact_id' | 'number'>, 'order_check', 'the bill did not arrive')
  }
  if (order) await need(db, order, 'order_check', 'ask for the address, the form did not arrive')
}
