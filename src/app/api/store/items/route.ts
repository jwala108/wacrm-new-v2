// The price list. Everybody in the team reads it straight from the database.
// POST { id?, …item } → { id } (owner and admins)
// PATCH { id, in_stock?, is_on? } → { ok } (agents too: out of stock cannot wait for the owner)
// DELETE { id } → { ok } (owner and admins); orders keep their own copy of name and price
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { badRequest, isId, notFound, storeRoute } from '@/lib/store/api'
import { ITEM_LIMIT, readItem } from '@/lib/store/list'

const t = getT('Api')

export const POST = (request: Request) =>
  storeRoute('admin', async ({ accountId }) => {
    const body = await request.json().catch(() => null)
    const item = readItem(body)
    if (!item || (body.id !== undefined && !isId(body.id))) return badRequest()
    const db = supabaseAdmin()
    if (!body.id) {
      const { count } = await db.from('store_items').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
      if ((count ?? 0) >= ITEM_LIMIT) return NextResponse.json({ error: t('store.listFull', { max: ITEM_LIMIT }) }, { status: 409 })
    }
    const { data, error } = body.id
      ? await db.from('store_items').update(item).eq('id', body.id).eq('account_id', accountId).select('id').maybeSingle()
      : await db.from('store_items').insert({ ...item, account_id: accountId }).select('id').single()
    if (error?.code === '23505') return NextResponse.json({ error: t('store.codeTaken') }, { status: 409 })
    if (error) throw new Error(error.message)
    return data ? NextResponse.json({ id: data.id }) : notFound()
  })

export const PATCH = (request: Request) =>
  storeRoute('agent', async ({ accountId }) => {
    const body = await request.json().catch(() => null)
    const change: Record<string, boolean> = {}
    for (const key of ['in_stock', 'is_on']) if (typeof body?.[key] === 'boolean') change[key] = body[key]
    if (!isId(body?.id) || Object.keys(change).length === 0) return badRequest()
    const { data, error } = await supabaseAdmin().from('store_items').update(change).eq('id', body.id).eq('account_id', accountId).select('id').maybeSingle()
    if (error) throw new Error(error.message)
    return data ? NextResponse.json({ ok: true }) : notFound()
  })

export const DELETE = (request: Request) =>
  storeRoute('admin', async ({ accountId }) => {
    const body = await request.json().catch(() => null)
    if (!isId(body?.id)) return badRequest()
    const { error } = await supabaseAdmin().from('store_items').delete().eq('id', body.id).eq('account_id', accountId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  })
