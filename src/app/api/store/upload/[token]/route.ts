// The customer's side of the documents. No sign-in: the link is the key. It
// shows what is missing and takes files; it never gives one back.
// GET → { business, number, agreed, documents: [{ id, name, status, reason }] }
// POST → { ok }: agreed to what the page says
// PUT ?document=…&name=… with the file as the body → { ok }
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { badRequest, isId, storeErrorResponse } from '@/lib/store/api'
import { readBody } from '@/lib/store/body'
import { putFile } from '@/lib/store/files'
import { hashToken, orderOfLink } from '@/lib/store/links'

const t = getT('Api')
type Params = { params: Promise<{ token: string }> }

async function open(request: Request, params: Params['params'], work: (link: NonNullable<Awaited<ReturnType<typeof orderOfLink>>>, token: string) => Promise<NextResponse>) {
  try {
    const limit = await checkRateLimit(`store-upload:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const { token } = await params
    const link = await orderOfLink(supabaseAdmin(), token)
    if (!link) return NextResponse.json({ error: t('store.linkOver') }, { status: 404 })
    return await work(link, token)
  } catch (err) {
    return storeErrorResponse(err)
  }
}

export const GET = (request: Request, { params }: Params) =>
  open(request, params, async (link) => {
    const db = supabaseAdmin()
    const [{ data: account }, { data: documents, error }, { data: store }] = await Promise.all([
      db.from('accounts').select('name, brand_name').eq('id', link.accountId).single(),
      db.from('store_documents').select('id, name, status, reason').eq('order_id', link.orderId).order('position'),
      db.from('store_settings').select('seller, delete_after_days').eq('account_id', link.accountId).single(),
    ])
    if (error) throw new Error(error.message)
    return NextResponse.json({
      business: store?.seller?.name || account?.brand_name || account?.name, number: link.number, agreed: link.agreed, days: store?.delete_after_days, documents,
    })
  })

export const POST = (request: Request, { params }: Params) =>
  open(request, params, async (_, token) => {
    const { error } = await supabaseAdmin().from('store_links').update({ agreed_at: new Date().toISOString() }).eq('token_hash', hashToken(token)).is('agreed_at', null)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  })

export const PUT = (request: Request, { params }: Params) =>
  open(request, params, async (link) => {
    const query = new URL(request.url).searchParams
    const id = query.get('document')
    if (!link.agreed || !isId(id)) return badRequest()
    const db = supabaseAdmin()
    const { data } = await db.from('store_documents').select('id, status').eq('id', id).eq('order_id', link.orderId).maybeSingle()
    // One that is found right stays as it is.
    if (!data || data.status === 'ok') return badRequest()
    await putFile(db, link.accountId, id, await readBody(request), query.get('name') ?? '', 'link')
    return NextResponse.json({ ok: true }, { status: 201 })
  })
