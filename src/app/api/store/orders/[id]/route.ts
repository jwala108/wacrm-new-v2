// One order.
// GET → { files: [{ id, document_id, name, mime, size }] | null }: null when this person may not open them
// POST { do, … } → { ok, … }. Agents, for leads they see; giving money back
// and taking a written-down payment out again: owner and admins.
import { NextResponse } from 'next/server'

import type { AccountContext } from '@/lib/auth/account'
import { ForbiddenError } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { badRequest, isId, isWhole, mayOpenFiles, notBlocked, notFound, storeRoute, visibleOrder } from '@/lib/store/api'
import { moveChatFile } from '@/lib/store/chat-file'
import { StoreError, storeError } from '@/lib/store/errors'
import { documentLink } from '@/lib/store/links'
import { askAddress, cancelOpenBill, cancelOrder, changeOrder, checkBill, giveBack, linesFor, move, openBillOf, sendBill, takeByHand } from '@/lib/store/orders'
import { readForm, readTypedAddress } from '@/lib/store/read'
import { runSends } from '@/lib/store/sends'

export const maxDuration = 60
const t = getT('LibErrors.auth')

/** The parts of an order a member can be kept from on their own. */
const PART: Record<string, 'store_payments' | 'store_documents'> = {
  bill: 'store_payments', cancel_bill: 'store_payments', check_bill: 'store_payments', payment: 'store_payments', undo_payment: 'store_payments', refund: 'store_payments',
  ask_documents: 'store_documents', document_link: 'store_documents', add_document: 'store_documents', remove_document: 'store_documents',
  chat_file: 'store_documents', delete_files: 'store_documents',
}

const adminOnly = (ctx: AccountContext) => {
  if (!hasMinRole(ctx.role, 'admin')) throw new ForbiddenError(t('requiresRole', { min: t('roleNames.admin') }))
}

export const GET = (_: Request, { params }: { params: Promise<{ id: string }> }) =>
  storeRoute('viewer', async (ctx) => {
    await notBlocked(ctx, 'store_documents')
    const order = await visibleOrder(ctx, (await params).id)
    if (!order) return notFound()
    if (!(await mayOpenFiles(ctx, order.contact_id))) return NextResponse.json({ files: null })
    const { data, error } = await supabaseAdmin().from('store_files').select('id, document_id, name, mime, size, document:store_documents!inner(order_id)')
      .eq('account_id', ctx.accountId).eq('document.order_id', order.id).order('created_at')
    if (error) throw new Error(error.message)
    return NextResponse.json({ files: data.map(({ id, document_id, name, mime, size }) => ({ id, document_id, name, mime, size })) })
  }, 'read')

export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  storeRoute('agent', async (ctx) => {
    const order = await visibleOrder(ctx, (await params).id)
    if (!order) return notFound()
    const b = await request.json().catch(() => null)
    if (typeof b?.do === 'string' && Object.hasOwn(PART, b.do)) await notBlocked(ctx, PART[b.do])
    const db = supabaseAdmin()
    const me = ctx.userId
    const fine = (more: object = {}) => NextResponse.json({ ok: true, ...more })
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { error } = await db.rpc(name, args)
      if (error) throw storeError(error)
    }
    const set = async (change: object, kind: string) => {
      const { error } = await db.from('store_orders').update(change).eq('id', order.id)
      if (error) throw new Error(error.message)
      await db.from('store_events').insert({ order_id: order.id, kind, actor: me })
    }

    switch (b?.do) {
      case 'move':
        if (!isId(b.step_id)) return badRequest()
        await move(db, order.id, b.step_id, b.tell !== false, me)
        await runSends(db, order.id)
        return fine()
      case 'change': {
        const form = readForm(b)
        if (!form) return badRequest()
        if (order.paid_paise > 0) throw new StoreError('already_paid')
        // Read first: a bill is not taken back for a change that cannot be made.
        const lines = await linesFor(db, ctx.accountId, form.lines)
        await changeOrder(db, order.id, lines, form.discount, form.delivery ?? order.delivery_paise, me)
        return fine()
      }
      case 'cancel':
        if (order.status === 'cancelled') return fine()
        {
          const left = await cancelOrder(db, order.id, b.tell !== false, me)
          await runSends(db, order.id)
          return fine({ bill_open: left === 'bill_open' })
        }
      case 'note':
        if (typeof b.note !== 'string' || b.note.length > 1000) return badRequest()
        await set({ note: b.note.trim() }, 'note')
        return fine()
      case 'address': {
        const address = readTypedAddress(b.address)
        if (!address) return badRequest()
        // The bill shows where it goes, so an open one is taken back first.
        await cancelOpenBill(db, order.id, me)
        await set({ address }, 'address')
        return fine()
      }
      case 'ask_address':
        await askAddress(db, order)
        return fine()
      case 'checked':
        await set({ problem: null }, 'checked')
        return fine()

      case 'bill':
        await sendBill(db, order.id, me)
        return fine()
      case 'cancel_bill':
        await cancelOpenBill(db, order.id, me)
        return fine()
      case 'check_bill': {
        const bill = await openBillOf(db, order.id)
        if (!bill) return fine()
        const { status } = await checkBill(db, bill)
        await runSends(db, order.id)
        return fine({ status })
      }
      case 'payment': {
        const method = typeof b.method === 'string' ? b.method.trim() : ''
        if (!isWhole(b.amount_paise, 1, 10_000_000_000) || !method || method.length > 30 || String(b.note ?? '').length > 200) return badRequest()
        const left = await takeByHand(db, order.id, b.amount_paise, method, String(b.note ?? '').trim(), b.tell === true, me)
        await runSends(db, order.id)
        return fine({ bill_open: left === 'bill_open' })
      }
      case 'undo_payment': {
        adminOnly(ctx)
        if (!(await ownRow(ctx, 'store_payments', b.payment_id, order.id))) return notFound()
        await rpc('undo_store_payment', { p_payment: b.payment_id, p_actor: me })
        return fine()
      }
      case 'refund': {
        adminOnly(ctx)
        if (!isWhole(b.amount_paise, 1, 10_000_000_000) || typeof b.by_hand !== 'boolean') return badRequest()
        if (!(await ownRow(ctx, 'store_payments', b.payment_id, order.id))) return notFound()
        const status = await giveBack(db, b.payment_id, b.amount_paise, b.by_hand, me)
        await runSends(db, order.id)
        return fine({ status })
      }

      case 'ask_documents':
        // Also after the last reminder, by hand.
        await db.from('store_sends').insert({ account_id: ctx.accountId, order_id: order.id, kind: 'documents' })
        await runSends(db, order.id)
        return fine()
      case 'document_link':
        return fine({ url: await documentLink(db, order.id) })
      case 'add_document': {
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name || name.length > 60) return badRequest()
        const { error } = await db.from('store_documents').insert({ order_id: order.id, name, position: 100_000 })
        // There already: nothing to do.
        if (error && error.code !== '23505') throw new Error(error.message)
        return fine()
      }
      case 'remove_document': {
        if (!(await ownRow(ctx, 'store_documents', b.document_id, order.id)) || !(await mayOpenFiles(ctx, order.contact_id))) return notFound()
        const { error } = await db.from('store_documents').delete().eq('id', b.document_id)
        if (error) throw new Error(error.message)
        return fine()
      }
      case 'chat_file': {
        if (!isId(b.message_id) || !(await ownRow(ctx, 'store_documents', b.document_id, order.id)) || !order.contact_id) return notFound()
        await moveChatFile(db, { accountId: ctx.accountId, contactId: order.contact_id, messageId: b.message_id, documentId: b.document_id })
        return fine()
      }
      case 'delete_files':
        if (!(await mayOpenFiles(ctx, order.contact_id))) return notFound()
        await rpc('delete_store_files', { p_order: order.id, p_actor: me })
        return fine()
    }
    return badRequest()
  })

/** The row belongs to this order; read as the person. */
async function ownRow(ctx: AccountContext, table: string, id: unknown, orderId: string): Promise<boolean> {
  if (!isId(id)) return false
  const { data } = await ctx.supabase.from(table).select('id').eq('id', id).eq('order_id', orderId).maybeSingle()
  return Boolean(data)
}
