// One document of an order: the owner, the admins and whoever the lead belongs to.
// GET → { files: [{ id, name, mime, size }] }
// POST { ok, reason? } → { ok }: right, or needed again (then what was sent is deleted)
// PUT (a file as the body, its name in ?name=) → { ok }: put in by the team
import { NextResponse } from 'next/server'

import type { AccountContext } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { badRequest, isId, mayOpenFiles, notFound, storeRoute, visibleOrder } from '@/lib/store/api'
import { storeError } from '@/lib/store/errors'
import { putFile } from '@/lib/store/files'
import { readBody } from '@/lib/store/body'

type Params = { params: Promise<{ id: string }> }

async function mine(ctx: AccountContext, params: Params['params']): Promise<string | null> {
  const { id } = await params
  if (!isId(id)) return null
  const { data } = await ctx.supabase.from('store_documents').select('order_id').eq('id', id).maybeSingle()
  const order = data ? await visibleOrder(ctx, data.order_id) : null
  return order && (await mayOpenFiles(ctx, order.contact_id)) ? id : null
}

export const GET = (_: Request, { params }: Params) =>
  storeRoute('agent', async (ctx) => {
    const id = await mine(ctx, params)
    if (!id) return notFound()
    const { data, error } = await supabaseAdmin().from('store_files').select('id, name, mime, size').eq('document_id', id).eq('account_id', ctx.accountId).order('created_at')
    if (error) throw new Error(error.message)
    return NextResponse.json({ files: data })
  }, 'read')

export const POST = (request: Request, { params }: Params) =>
  storeRoute('agent', async (ctx) => {
    const id = await mine(ctx, params)
    if (!id) return notFound()
    const body = await request.json().catch(() => null)
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
    if (typeof body?.ok !== 'boolean' || reason.length > 200) return badRequest()
    const { error } = await supabaseAdmin().rpc('check_store_document', { p_document: id, p_ok: body.ok, p_reason: reason || null, p_actor: ctx.userId })
    if (error) throw storeError(error)
    return NextResponse.json({ ok: true })
  })

export const PUT = (request: Request, { params }: Params) =>
  storeRoute('agent', async (ctx) => {
    const id = await mine(ctx, params)
    if (!id) return notFound()
    await putFile(supabaseAdmin(), ctx.accountId, id, await readBody(request), new URL(request.url).searchParams.get('name') ?? '', 'team')
    return NextResponse.json({ ok: true }, { status: 201 })
  })
