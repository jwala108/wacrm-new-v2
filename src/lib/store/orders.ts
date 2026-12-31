import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchLeadStageEvent } from '@/lib/capi/dispatch'
import { outcomeOf } from '@/lib/drip/runner'
import { engineSendInteractive, engineSendText, loadAccountMetaCredentials } from '@/lib/flows/meta-send'
import { decrypt } from '@/lib/whatsapp/encryption'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { addressComplete, addressMessage, billMessage, billText, itemKindOf, sellerComplete, statusMessage, type Seen } from './bill'
import { chatOf } from './chat'
import { StoreError, storeError } from './errors'
import { lookupBill, refundBill } from './meta'
import { lineOf, owedOf, rupees, sumsOf } from './money'
import type { Address, ItemKind, OrderLine, StoreBill, StoreItem, StoreOrder, StoreSettings, Sums } from './types'
import { billIsOut } from './types'

// Orders and their money. The rules that must hold when two things happen at
// once are in the database (migration 202); here is what talks to WhatsApp.

export async function storeOf(db: SupabaseClient, accountId: string): Promise<StoreSettings | null> {
  const { data, error } = await db.from('store_settings').select('*').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.is_on ? (data as StoreSettings) : null
}

export async function orderOf(db: SupabaseClient, orderId: string): Promise<{ order: StoreOrder; lines: OrderLine[] }> {
  const { data, error } = await db.from('store_orders').select('*, lines:store_order_items(*)').eq('id', orderId).order('id', { referencedTable: 'store_order_items' }).single()
  if (error) throw new Error(error.message)
  const { lines, ...order } = data as StoreOrder & { lines: OrderLine[] }
  return { order, lines }
}

export interface Wanted {
  item_id: string
  option_id?: string | null
  quantity: number
  /** Another price than the list's; only a person of the team may give one. */
  price_paise?: number | null
}

export type NewLine = OrderLine & { documents: string[]; kind: ItemKind }

/** The list's own prices for what is wanted. Throws for an item that is not there or not on sale. */
export async function linesFor(db: SupabaseClient, accountId: string, wanted: Wanted[]): Promise<NewLine[]> {
  if (wanted.length === 0) throw new StoreError('no_item')
  const { data, error } = await db.from('store_items').select('*').eq('account_id', accountId).in('id', [...new Set(wanted.map((w) => w.item_id))])
  if (error) throw new Error(error.message)
  const items = new Map((data as StoreItem[]).map((i) => [i.id, i]))
  return wanted.map((w) => {
    const item = items.get(w.item_id)
    if (!item || !item.is_on || !item.in_stock) throw new StoreError('no_item', item?.name)
    const option = w.option_id ? item.options.find((o) => o.id === w.option_id) : undefined
    if (item.options.length > 0 ? !option?.in_stock : w.option_id) throw new StoreError('no_item', item.name)
    const price = w.price_paise ?? option?.price_paise ?? item.price_paise
    return {
      item_id: item.id,
      option_id: option?.id ?? null,
      name: option ? `${item.name} (${option.name})` : item.name,
      quantity: w.quantity,
      ...lineOf(item, price, w.quantity),
      gst_percent: Number(item.gst_percent),
      documents: item.documents,
      kind: item.kind,
    }
  })
}

export async function makeOrder(
  db: SupabaseClient,
  store: StoreSettings,
  contactId: string,
  lines: NewLine[],
  more: {
    source: StoreOrder['source']
    sourceKey?: string
    createdBy?: string
    address?: Address | null
    note?: string
    problem?: string
    discount?: number
    delivery?: number
  },
): Promise<StoreOrder> {
  const kind = itemKindOf(lines)
  const sums = sumsOf(lines, more.delivery ?? (kind === 'product' ? store.delivery_paise : 0), more.discount)
  const { data, error } = await db.rpc('make_store_order', {
    p_account: store.account_id,
    p_contact: contactId,
    p_order: {
      ...sums,
      kind,
      source: more.source,
      source_key: more.sourceKey ?? null,
      created_by: more.createdBy ?? null,
      address: more.address ?? null,
      note: more.note ?? '',
      problem: more.problem ?? null,
    },
    p_lines: lines,
  })
  if (error) throw storeError(error)
  return data as StoreOrder
}

/** Other items, price or discount. A bill that is out is cancelled first; one that is paid stays. */
export async function changeOrder(db: SupabaseClient, orderId: string, lines: NewLine[], discount: number, delivery: number, actor: string): Promise<Sums> {
  await cancelOpenBill(db, orderId, actor)
  const sums = sumsOf(lines, delivery, discount)
  const { error } = await db.rpc('change_store_order', { p_order: orderId, p_sums: { ...sums, kind: itemKindOf(lines) }, p_lines: lines, p_actor: actor })
  if (error) throw storeError(error)
  return sums
}

/**
 * What comes next for an order that a customer made: the address, then the
 * bill, or the first message when nobody pays here.
 */
export async function goOn(db: SupabaseClient, store: StoreSettings, orderId: string): Promise<'address' | 'bill' | 'message' | 'check'> {
  const { order } = await orderOf(db, orderId)
  if (order.problem) {
    await need(db, order, 'order_check', order.problem)
    return 'check'
  }
  if (order.kind === 'product' && !addressComplete(order.address)) {
    await askAddress(db, order)
    return 'address'
  }
  if (store.payment_on && order.total_paise > 0) {
    try {
      await sendBill(db, orderId, null)
    } catch (err) {
      if (!(err instanceof StoreError)) throw err
      await need(db, order, 'order_check', `the bill was not sent (${err.code})`)
      return 'check'
    }
    return 'bill'
  }
  await tellStep(db, order)
  await move(db, orderId, null, true, null)
  return 'message'
}

/** The message of the step it is on; for a new order. */
export async function tellStep(db: SupabaseClient, order: StoreOrder): Promise<void> {
  const { data: step } = await db.from('store_steps').select('id, message_on, message').eq('id', order.step_id ?? '').maybeSingle()
  if (!step?.message_on || !step.message.trim()) return
  const { error } = await db.from('store_sends').insert({ account_id: order.account_id, order_id: order.id, kind: 'step', step_id: step.id })
  if (error) throw new Error(error.message)
}

export async function move(db: SupabaseClient, orderId: string, stepId: string | null, tell: boolean, actor: string | null): Promise<void> {
  const { error } = await db.rpc('move_store_order', { p_order: orderId, p_step: stepId, p_tell: tell, p_actor: actor })
  if (error) throw storeError(error)
}

export async function need(db: SupabaseClient, order: Pick<StoreOrder, 'contact_id' | 'number'>, reason: string, detail = ''): Promise<void> {
  if (!order.contact_id) return
  const { error } = await db.rpc('raise_need', { p_contact_id: order.contact_id, p_reason: reason, p_detail: `#${order.number}${detail ? `: ${detail}` : ''}` })
  if (error) console.error('[store] raise_need failed:', error.message)
}

export async function askAddress(db: SupabaseClient, order: StoreOrder): Promise<void> {
  if (!order.contact_id) throw new StoreError('no_lead')
  const chat = await chatOf(db, order.account_id, order.contact_id)
  if (!chat.whatsapp || !chat.open) throw new StoreError('window')
  const interactive = addressMessage(order.number, order.customer.name, order.customer.phone)
  const { whatsapp_message_id } = await engineSendInteractive({
    ...chat,
    interactive,
    shown: { kind: 'buttons', body: (interactive.body as { text: string }).text, buttons: [{ id: 'store_address', title: 'Provide address' }] },
  })
  await db.from('store_orders').update({ address_wamid: whatsapp_message_id }).eq('id', order.id)
}

/** Sends the bill for what is due. The order never has two that can be paid. */
export async function sendBill(db: SupabaseClient, orderId: string, actor: string | null): Promise<void> {
  const { order, lines } = await orderOf(db, orderId)
  const store = await storeOf(db, order.account_id)
  if (!store) throw new StoreError('store_off')
  if (!store.payment_on || !store.configuration || store.payment_problem) throw new StoreError('payment_off')
  if (!sellerComplete(store.seller)) throw new StoreError('seller')
  if (order.problem) throw new StoreError('check_first')
  if (order.kind === 'product' && !addressComplete(order.address)) throw new StoreError('address')
  if (!order.contact_id) throw new StoreError('no_lead')
  const chat = await chatOf(db, order.account_id, order.contact_id)
  if (!chat.whatsapp) throw new StoreError('no_whatsapp')
  // Meta: only numbers in India can pay in WhatsApp.
  if (!chat.phone || !/^\+?91\d{10}$/.test(chat.phone.replace(/[\s-]/g, ''))) throw new StoreError('number')
  if (!chat.open) throw new StoreError('window')

  const { phoneNumberId } = await loadAccountMetaCredentials(db, order.account_id)
  const { data, error } = await db.rpc('open_store_bill', { p_order: orderId, p_configuration: store.configuration, p_phone_number_id: phoneNumberId, p_actor: actor })
  if (error) throw storeError(error)
  const bill = data as StoreBill

  let wamid: string | null = null
  try {
    const body = billText(order.number, lines)
    await engineSendInteractive({
      ...chat,
      interactive: billMessage(order, lines, bill, store.seller, body),
      shown: { kind: 'buttons', body: `${body}\nTotal: ${rupees(bill.amount_paise)}`, buttons: [{ id: 'store_bill', title: 'Review and pay' }] },
      onAccepted: (id) => {
        wamid = id
      },
    })
  } catch (err) {
    if (!wamid) {
      // The line broke, so Meta may have it: the timer asks. No second bill until then.
      if (outcomeOf(err) === 'uncertain') throw new StoreError('not_sent')
      const problem = (err instanceof MetaApiError && err.details) || (err instanceof Error ? err.message : String(err))
      await settle(db, bill.id, null, problem)
      throw new StoreError('not_sent', problem)
    }
    console.error('[store] bill sent, but not saved to the chat:', err instanceof Error ? err.message : err)
  }
  await settle(db, bill.id, wamid, null)
}

async function settle(db: SupabaseClient, billId: string, wamid: string | null, problem: string | null) {
  const { error } = await db.rpc('settle_store_bill', { p_bill: billId, p_wamid: wamid, p_problem: problem })
  if (error) throw new Error(error.message)
}

/** Meta does not know a bill that never arrived there. A limit, a permission or a token says nothing about the bill. */
export function billUnknown(err: unknown): boolean {
  if (!(err instanceof MetaApiError) || (err.httpStatus !== 400 && err.httpStatus !== 404)) return false
  const code = err.code ?? 0
  const noAnswer = [1, 2, 3, 4, 10, 17, 32, 190, 368, 613, 80007, 130429, 130497, 131000, 131005, 131016, 131031, 131048, 131056, 131057, 133004]
  return !noAnswer.includes(code) && !(code >= 200 && code <= 299)
}

/** Asks Meta how a bill stands and writes it down. Safe to run again and again. */
export async function checkBill(db: SupabaseClient, bill: StoreBill): Promise<{ status: StoreBill['status']; paid_now: boolean }> {
  const { data: config, error: unset } = await db.from('whatsapp_config').select('access_token').eq('account_id', bill.account_id).single()
  if (unset) throw new Error(unset.message)
  let seen: Seen
  try {
    seen = await lookupBill(bill, decrypt(config.access_token))
  } catch (err) {
    if (bill.status !== 'sending' || !billUnknown(err)) throw err
    seen = { found: false, captured: false, checking: false, refunds: [] }
  }
  const { data, error } = await db.rpc('sync_store_bill', { p_bill: bill.id, p_seen: seen })
  if (error) throw new Error(error.message)
  const result = data as { status: StoreBill['status']; paid_now: boolean; full_now: boolean }
  if (result.full_now) await bought(db, bill.order_id)
  return result
}

/** Paid in full: the lead is a customer, and Meta hears what it was worth. */
export async function bought(db: SupabaseClient, orderId: string): Promise<void> {
  try {
    const { order } = await orderOf(db, orderId)
    if (!order.contact_id || order.status === 'cancelled') return
    const [{ data: stages }, { data: contact }] = await Promise.all([
      db.from('lead_stages').select('id, meta_event').eq('account_id', order.account_id).eq('meta_event', 'Purchase').order('position'),
      db.from('contacts').select('lead_stage_id').eq('id', order.contact_id).maybeSingle(),
    ])
    // Once a customer, always one: the second order is no new conversion of the same ad.
    if (!contact || !stages?.length || stages.some((s) => s.id === contact.lead_stage_id)) return
    const { error } = await db.from('contacts').update({ lead_stage_id: stages[0].id, lead_value: order.total_paise / 100 }).eq('id', order.contact_id).eq('account_id', order.account_id)
    if (error) throw new Error(error.message)
    await dispatchLeadStageEvent({ db, accountId: order.account_id, contactId: order.contact_id, stageId: stages[0].id, previousStageId: contact.lead_stage_id })
  } catch (err) {
    // The money is written down; a stage can be set by hand.
    console.error('[store] lead stage after payment failed:', err instanceof Error ? err.message : err)
  }
}

export async function openBillOf(db: SupabaseClient, orderId: string): Promise<StoreBill | null> {
  const { data, error } = await db.from('store_bills').select('*').eq('order_id', orderId).in('status', ['sending', 'open', 'checking']).maybeSingle()
  if (error) throw new Error(error.message)
  return data as StoreBill | null
}

/**
 * Takes a bill back, so that it cannot be paid any more. Meta refuses when it
 * was paid a moment ago; then the money counts and this throws 'just_paid'.
 */
export async function cancelOpenBill(db: SupabaseClient, orderId: string, actor: string | null): Promise<void> {
  const bill = await openBillOf(db, orderId)
  if (!bill) return
  const now = await checkBill(db, bill)
  if (now.status === 'paid') throw new StoreError('just_paid')
  if (now.status === 'checking') throw new StoreError('checking')
  if (!billIsOut(now.status)) return
  if (now.status === 'sending') throw new StoreError('checking')
  const { order } = await orderOf(db, orderId)
  const chat = order.contact_id ? await chatOf(db, order.account_id, order.contact_id) : null
  if (!chat?.open) throw new StoreError('window')
  try {
    await engineSendInteractive({
      ...chat,
      interactive: statusMessage(bill.reference_id, 'canceled', `The bill for order #${order.number} is cancelled. Please do not pay it.`),
      shown: { kind: 'buttons', body: `The bill for order #${order.number} is cancelled. Please do not pay it.`, buttons: [] },
    })
  } catch (err) {
    // 2047: paid already. 2046: not in a state to be cancelled, which paid is one of.
    if (err instanceof MetaApiError && [2046, 2047].includes(err.code ?? 0) && (await checkBill(db, bill)).status === 'paid') throw new StoreError('just_paid')
    if (err instanceof MetaApiError) throw new StoreError('not_sent', err.details ?? err.message)
    throw err
  }
  const { error } = await db.rpc('end_store_bill', { p_bill: bill.id, p_status: 'cancelled', p_problem: null, p_actor: actor })
  if (error) throw new Error(error.message)
}

/** 'bill_open': the order is cancelled, but its bill can be paid until it runs out. */
export async function cancelOrder(db: SupabaseClient, orderId: string, tell: boolean, actor: string): Promise<'ok' | 'bill_open'> {
  let left = false
  try {
    await cancelOpenBill(db, orderId, actor)
  } catch (err) {
    if (!(err instanceof StoreError && err.code === 'window')) throw err
    left = true
  }
  const { error } = await db.rpc('cancel_store_order', { p_order: orderId, p_tell: tell, p_actor: actor })
  if (error) throw storeError(error)
  const { order } = await orderOf(db, orderId)
  if (owedOf(order) > 0) await need(db, order, 'refund_due')
  return left ? 'bill_open' : 'ok'
}

/** Cash, a bank transfer, and so on. The bill in WhatsApp is taken back when nothing is due any more. */
export async function takeByHand(
  db: SupabaseClient, orderId: string, amountPaise: number, method: string, note: string, tell: boolean, actor: string,
): Promise<'ok' | 'bill_open'> {
  const { data, error } = await db.rpc('take_store_payment', {
    p_order: orderId, p_amount: amountPaise, p_method: method, p_note: note, p_tell: tell, p_actor: actor,
  })
  if (error) throw storeError(error)
  if ((data as { full_now: boolean }).full_now) await bought(db, orderId)
  try {
    // Also after a part: the old bill asks for too much.
    await cancelOpenBill(db, orderId, actor)
    return 'ok'
  } catch (err) {
    // Paid twice is seen on the order; anything else leaves the bill as it is, and says so.
    if (err instanceof StoreError && err.code === 'just_paid') return 'ok'
    console.error('[store] the bill stays open:', err instanceof Error ? err.message : err)
    return 'bill_open'
  }
}

export async function giveBack(db: SupabaseClient, paymentId: string, amountPaise: number, byHand: boolean, actor: string): Promise<'done' | 'pending' | 'failed'> {
  const { data, error } = await db.rpc('start_store_refund', { p_payment: paymentId, p_amount: amountPaise, p_by_hand: byHand, p_actor: actor })
  if (error) throw storeError(error)
  const refund = data as { id: string; order_id: string; status: string }
  if (refund.status === 'done') return 'done'
  const { data: payment, error: unread } = await db.from('store_payments').select('bill:store_bills(*)').eq('id', paymentId).single()
  if (unread) throw new Error(unread.message)
  const bill = payment.bill as unknown as StoreBill
  let result: { id: string | null; status: 'pending' | 'done' | 'failed'; problem?: string }
  try {
    const { accessToken } = await loadAccountMetaCredentials(db, bill.account_id)
    result = await refundBill(bill, amountPaise, accessToken)
  } catch (err) {
    // No answer: it may be under way. The timer finds it in the lookup, or gives up after half an hour.
    if (outcomeOf(err) === 'uncertain') return 'pending'
    result = { id: null, status: 'failed', problem: (err instanceof MetaApiError && err.details) || (err instanceof Error ? err.message : String(err)) }
  }
  await settleRefund(db, refund.id, result.status, result.id, result.problem ?? null)
  if (result.status === 'failed') await need(db, (await orderOf(db, refund.order_id)).order, 'refund_due')
  return result.status
}

async function settleRefund(db: SupabaseClient, id: string, status: string, outside: string | null, problem: string | null) {
  const { error } = await db.rpc('settle_store_refund', { p_refund: id, p_status: status, p_outside: outside, p_problem: problem })
  if (error) throw new Error(error.message)
}

/** A refund whose request got no answer and that Meta still does not know after half an hour did not happen. */
export async function dropLostRefunds(db: SupabaseClient, orderId: string): Promise<void> {
  const { data } = await db.from('store_refunds').select('id').eq('order_id', orderId).eq('status', 'pending').is('outside_id', null)
    .lt('created_at', new Date(Date.now() - 30 * 60_000).toISOString())
  for (const r of data ?? []) {
    await settleRefund(db, r.id, 'failed', null, 'Razorpay did not answer')
    await need(db, (await orderOf(db, orderId)).order, 'refund_due')
  }
}

/** Tells the customer a plain sentence, if it is allowed now. */
export async function say(db: SupabaseClient, accountId: string, contactId: string, text: string): Promise<void> {
  const chat = await chatOf(db, accountId, contactId)
  if (chat.open) await engineSendText({ ...chat, text })
}

/** The whole price list; the database hands out 1,000 rows at a time. */
export async function allItems(db: SupabaseClient, accountId: string): Promise<StoreItem[]> {
  const items: StoreItem[] = []
  for (;;) {
    const { data, error } = await db.from('store_items').select('*').eq('account_id', accountId).order('name').order('id').range(items.length, items.length + 999)
    if (error) throw new Error(error.message)
    items.push(...(data as StoreItem[]))
    if (data.length < 1000) return items
  }
}
