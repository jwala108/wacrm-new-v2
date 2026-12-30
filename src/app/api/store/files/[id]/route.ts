// GET → the file itself. Every time it is opened stands in the order's history.
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isId, mayOpenFiles, notFound, storeRoute, visibleOrder } from '@/lib/store/api'
import { readFile } from '@/lib/store/files'

export const GET = (_: Request, { params }: { params: Promise<{ id: string }> }) =>
  storeRoute('agent', async (ctx) => {
    const { id } = await params
    if (!isId(id)) return notFound()
    const db = supabaseAdmin()
    const { data, error } = await db.from('store_files').select('path, file_key, mime, document:store_documents!inner(name, order_id)')
      .eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
    if (error) throw new Error(error.message)
    const document = data?.document as unknown as { name: string; order_id: string } | undefined
    const order = document ? await visibleOrder(ctx, document.order_id) : null
    if (!data || !document || !order || !(await mayOpenFiles(ctx, order.contact_id))) return notFound()
    const bytes = await readFile(db, data)
    // First on record, then shown.
    const { error: unlogged } = await db.from('store_events').insert({ order_id: order.id, kind: 'file_opened', detail: { name: document.name }, actor: ctx.userId })
    if (unlogged) throw new Error(unlogged.message)
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': data.mime,
        'Content-Disposition': `inline; filename="document.${data.mime.split('/')[1]}"`,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    })
  }, 'read')
