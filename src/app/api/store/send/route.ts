// POST { contact_id, item_ids } → { ok }: items of the list, with an "Order" button, to a lead
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { badRequest, isId, notFound, storeRoute, visibleLead } from '@/lib/store/api'
import { StoreError } from '@/lib/store/errors'
import { sendItems } from '@/lib/store/items'
import { storeOf } from '@/lib/store/orders'
import type { StoreItem } from '@/lib/store/types'

export const POST = (request: Request) =>
  storeRoute('agent', async (ctx) => {
    const body = await request.json().catch(() => null)
    const ids = body?.item_ids
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 30 || !ids.every(isId)) return badRequest()
    if (!(await visibleLead(ctx, body.contact_id))) return notFound()
    const db = supabaseAdmin()
    const store = await storeOf(db, ctx.accountId)
    if (!store) throw new StoreError('store_off')
    if (ids.length > 5 && !store.catalog_id) return badRequest()
    const { data, error } = await db.from('store_items').select('*').eq('account_id', ctx.accountId).eq('is_on', true).in('id', ids)
    if (error) throw new Error(error.message)
    const items = ids.flatMap((id) => (data as StoreItem[]).find((i) => i.id === id) ?? [])
    if (items.length !== ids.length || items.some((i) => !i.in_stock)) throw new StoreError('no_item')
    await sendItems(db, store, body.contact_id, items)
    return NextResponse.json({ ok: true })
  })
