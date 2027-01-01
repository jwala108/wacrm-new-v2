// POST { contact_id, lines: [{ item_id, option_id?, quantity, price_paise? }], discount_paise?, delivery_paise?, note?, address?, next: 'bill'|'message'|'none' }
//   → { id, number, went: 'bill'|'address'|'message'|'check'|null, problem: words | null }
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { badRequest, notBlocked, notFound, storeRoute, visibleLead } from '@/lib/store/api'
import { StoreError } from '@/lib/store/errors'
import { goOn, linesFor, makeOrder, move, storeOf, tellStep } from '@/lib/store/orders'
import { readForm } from '@/lib/store/read'
import { runSends } from '@/lib/store/sends'

export const maxDuration = 60
const t = getT('Api')

export const POST = (request: Request) =>
  storeRoute('agent', async (ctx) => {
    const body = await request.json().catch(() => null)
    const form = readForm(body)
    if (!form || !['bill', 'message', 'none'].includes(body.next)) return badRequest()
    if (body.next === 'bill') await notBlocked(ctx, 'store_payments')
    if (!(await visibleLead(ctx, body.contact_id))) return notFound()
    const db = supabaseAdmin()
    const store = await storeOf(db, ctx.accountId)
    if (!store) throw new StoreError('store_off')
    const order = await makeOrder(db, store, body.contact_id, await linesFor(db, ctx.accountId, form.lines), {
      source: 'team', createdBy: ctx.userId, address: form.address, note: form.note, discount: form.discount, delivery: form.delivery,
    })
    let went: string | null = null
    let problem: string | null = null
    try {
      if (body.next === 'bill') went = await goOn(db, store, order.id)
      else if (body.next === 'message') {
        await tellStep(db, order)
        await move(db, order.id, null, true, ctx.userId)
        went = 'message'
      }
      await runSends(db, order.id)
    } catch (err) {
      // The order is made; only the message did not go.
      if (!(err instanceof StoreError)) throw err
      problem = t(`store.errors.${err.code}`)
    }
    return NextResponse.json({ id: order.id, number: order.number, went, problem }, { status: 201 })
  })
