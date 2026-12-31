// The price list as a CSV file (owner and admins).
// GET → the file
// POST { text } → { added, changed, wrong: [line numbers] }; the same code, or else the same name, is the same item
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { badRequest, storeRoute } from '@/lib/store/api'
import { ITEM_LIMIT, itemsFromCsv, itemsToCsv } from '@/lib/store/list'
import { allItems } from '@/lib/store/orders'

const t = getT('Api')

export const GET = () =>
  storeRoute('admin', async ({ accountId }) => {
    const items = await allItems(supabaseAdmin(), accountId)
    return new Response(itemsToCsv(items), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="price-list.csv"' },
    })
  }, 'read')

export const POST = (request: Request) =>
  storeRoute('admin', async ({ accountId }) => {
    const body = await request.json().catch(() => null)
    if (typeof body?.text !== 'string' || body.text.length > 2_000_000) return badRequest()
    const db = supabaseAdmin()
    const { data: store } = await db.from('store_settings').select('kind').eq('account_id', accountId).maybeSingle()
    const read = itemsFromCsv(body.text, store?.kind === 'products' ? 'product' : 'service')
    if (!read) return NextResponse.json({ error: t('store.fileHead') }, { status: 400 })

    const there = await allItems(db, accountId)
    const byCode = new Map(there.filter((i) => i.sku).map((i) => [i.sku, i]))
    const byName = new Map(there.map((i) => [i.name.toLowerCase(), i]))
    // The last line of the same item wins.
    const rows = new Map<string, Record<string, unknown>>()
    let changed = 0
    for (const item of read.items) {
      const old = (item.sku && byCode.get(item.sku)) || byName.get(item.name.toLowerCase())
      if (old && !rows.has(old.id)) changed++
      const id = old?.id ?? [...rows.values()].find((r) => (item.sku && r.sku === item.sku) || String(r.name).toLowerCase() === item.name.toLowerCase())?.id ?? crypto.randomUUID()
      rows.set(id as string, {
        ...item, id, account_id: accountId,
        ...(old ? {
          sku: item.sku ?? old.sku, photo_url: item.photo_url ?? old.photo_url, is_on: old.is_on,
          // An option keeps its id, by its name.
          options: item.options.map((o) => ({ ...o, id: old.options.find((x) => x.name.toLowerCase() === o.name.toLowerCase())?.id ?? o.id })),
        } : {}),
      })
    }
    if (there.length + rows.size - changed > ITEM_LIMIT) return NextResponse.json({ error: t('store.listFull', { max: ITEM_LIMIT }) }, { status: 409 })
    if (rows.size > 0) {
      const { error } = await db.from('store_items').upsert([...rows.values()])
      if (error?.code === '23505') return NextResponse.json({ error: t('store.codeTaken') }, { status: 409 })
      if (error) throw new Error(error.message)
    }
    return NextResponse.json({ added: rows.size - changed, changed, wrong: read.wrong })
  })
