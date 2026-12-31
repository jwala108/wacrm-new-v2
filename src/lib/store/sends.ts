import type { SupabaseClient } from '@supabase/supabase-js'

import { engineSendTemplate } from '@/lib/automations/meta-send'
import { templateProblem } from '@/lib/drip/message'
import { inTurns, outcomeOf } from '@/lib/drip/runner'
import { engineSendInteractive, engineSendText } from '@/lib/flows/meta-send'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { statusMessage } from './bill'
import { chatOf } from './chat'
import { documentLink } from './links'
import { dueOf, rupees } from './money'
import { checkBill, dropLostRefunds, openBillOf, orderOf } from './orders'
import { STORE_TEMPLATES } from './templates'
import { cancelledText, documentsText, fillText, itemsText, paidText, payReminderText, refundedText } from './text'
import type { StoreBill, StoreDocument, StoreStep } from './types'

// The messages of Store. Which are due, and for whom, is decided in the
// database (take_store_sends, migration 202); each is handed out once.

const BATCH = 20
const TIME_BUDGET_MS = 200_000

interface Send {
  id: number
  account_id: string
  order_id: string
  kind: 'step' | 'paid' | 'refunded' | 'cancelled' | 'documents' | 'pay_reminder' | 'document_reminder'
  bill_id: string | null
  step_id: string | null
  detail: string | null
}

interface Outcome {
  outcome: 'sent' | 'failed' | 'again' | 'wait' | 'dropped'
  wamid?: string
  problem?: string
}

const REMINDERS = new Set(['pay_reminder', 'document_reminder'])

async function sendOne(db: SupabaseClient, send: Send): Promise<Outcome> {
  let wamid: string | undefined
  const onAccepted = (id: string) => {
    wamid = id
  }
  try {
    if (send.kind === 'pay_reminder') {
      // Never remind one who paid a minute ago.
      const bill = await openBillOf(db, send.order_id)
      const status = bill && (await checkBill(db, bill)).status
      // The bank is still looking at a payment: when that comes to nothing, the reminder is due after all.
      if (status === 'checking' || status === 'sending') return { outcome: 'wait' }
      if (status !== 'open') return { outcome: 'dropped' }
    }
    const { order, lines } = await orderOf(db, send.order_id)
    if (!order.contact_id) return { outcome: 'dropped' }
    const chat = await chatOf(db, send.account_id, order.contact_id)
    const name = order.customer.name?.split(' ')[0] || 'there'

    const [{ data: step }, { data: documents }] = await Promise.all([
      db.from('store_steps').select('*').eq('id', send.step_id ?? '00000000-0000-0000-0000-000000000000').maybeSingle(),
      db.from('store_documents').select('*').eq('order_id', order.id).in('status', ['missing', 'again']).order('position'),
    ])
    const missing = (documents ?? []) as StoreDocument[]
    const wantsLink = send.kind === 'documents' || send.kind === 'document_reminder' || (send.kind === 'step' && missing.length > 0 && step?.message.includes('{link}'))
    const link = wantsLink ? await documentLink(db, order.id) : ''

    let text: string
    if (send.kind === 'step') {
      if (!step) return { outcome: 'dropped' }
      text = fillText((step as StoreStep).message, {
        name, number: order.number, items: itemsText(lines), total: rupees(order.total_paise), link, documents: missing.map((d) => d.name).join(', '),
      })
    } else if (send.kind === 'paid') text = paidText(Number(send.detail), order.number)
    else if (send.kind === 'refunded') text = refundedText(Number(send.detail), order.number)
    else if (send.kind === 'cancelled') text = cancelledText(order.number)
    else if (send.kind === 'pay_reminder') text = payReminderText(dueOf(order), order.number)
    else text = documentsText(order.number, missing, link)

    const { data: bill } = await db.from('store_bills').select('*').eq('order_id', order.id).not('wamid', 'is', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle<StoreBill>()

    if (!chat.open) {
      const [template, params] = wantsLink
        ? [STORE_TEMPLATES.documents, [name, String(order.number), link]]
        : send.kind === 'pay_reminder'
          ? [STORE_TEMPLATES.payment, [name, rupees(dueOf(order)), String(order.number)]]
          : [STORE_TEMPLATES.update, [name, String(order.number), text]]
      const { row } = await resolveTemplateRow(db, send.account_id, template)
      if (!chat.whatsapp || !row || templateProblem(row)) return { outcome: 'failed', problem: 'More than 24 hours since they wrote, and no approved message' }
      await engineSendTemplate({
        ...chat, templateName: template, language: row.language, onAccepted,
        // Meta takes no line breaks and no long gaps inside a blank.
        params: params.map((p) => p.replace(/\s+/g, ' ').slice(0, 600)),
      })
      return { outcome: 'sent', wamid }
    }

    // On a bill that was paid here, WhatsApp shows only what comes as an order status.
    if (send.kind === 'step' && step && bill?.status === 'paid' && chat.whatsapp) {
      try {
        await engineSendInteractive({
          ...chat, onAccepted, interactive: statusMessage(bill.reference_id, (step as StoreStep).wa_status, text), shown: { kind: 'buttons', body: text, buttons: [] },
        })
        return { outcome: 'sent', wamid }
      } catch (err) {
        // A step back, or the bill is closed already: then as plain text.
        if (wamid || !(err instanceof MetaApiError && [2046, 2047].includes(err.code ?? 0))) throw err
      }
    }
    await engineSendText({ ...chat, text, onAccepted, ...(send.kind === 'pay_reminder' && bill?.wamid ? { contextMessageId: bill.wamid } : {}) })
    return { outcome: 'sent', wamid }
  } catch (err) {
    const problem = (err instanceof MetaApiError && err.details) || (err instanceof Error ? err.message : String(err))
    if (wamid) {
      console.error('[store] sent, but not saved to the chat:', problem)
      return { outcome: 'sent', wamid }
    }
    return { outcome: REMINDERS.has(send.kind) && outcomeOf(err) === 'blocked' ? 'again' : 'failed', problem }
  }
}

/** Sends what is due, for one order right after a click, or for all by the timer. */
export async function runSends(db: SupabaseClient, orderId?: string, deadline = Date.now() + TIME_BUDGET_MS): Promise<void> {
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('take_store_sends', { p_limit: orderId ? 1 : BATCH, p_order: orderId ?? null })
    if (error) {
      console.error('[store] take_store_sends failed:', error.message)
      return
    }
    const due = (data ?? []) as Send[]
    if (due.length === 0) return
    await inTurns(due, async (send) => {
      const r = await sendOne(db, send)
      const args = { p_send: send.id, p_outcome: r.outcome, p_wamid: r.wamid ?? null, p_problem: r.problem ?? null }
      let { error: failed } = await db.rpc('settle_store_send', args)
      if (failed) ({ error: failed } = await db.rpc('settle_store_send', args))
      if (failed) console.error('[store] settle_store_send failed:', failed.message)
    })
  }
}

/** The timer's work: bills, refunds, messages, and files that are to go. */
export async function workStore(db: SupabaseClient): Promise<void> {
  const deadline = Date.now() + TIME_BUDGET_MS
  const { data, error } = await db.rpc('take_store_checks', { p_limit: 50 })
  if (error) console.error('[store] take_store_checks failed:', error.message)
  await inTurns((data ?? []) as StoreBill[], async (bill) => {
    try {
      await checkBill(db, bill)
      await dropLostRefunds(db, bill.order_id)
    } catch (err) {
      // Asked again in 10 minutes.
      console.error('[store] payment lookup failed:', err instanceof Error ? err.message : err)
    }
  })
  await runSends(db, undefined, deadline)
  const { data: dead } = await db.from('store_dead_files').select('path').limit(500)
  if (dead?.length) {
    const paths = dead.map((d) => d.path as string)
    const { error: failed } = await db.storage.from('store-documents').remove(paths)
    if (failed) console.error('[store] files not deleted:', failed.message)
    else await db.from('store_dead_files').delete().in('path', paths)
  }
}
