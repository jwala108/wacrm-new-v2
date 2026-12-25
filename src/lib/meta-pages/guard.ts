import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { metaRefused } from '@/lib/whatsapp/phone-tools'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { savedPages, type MetaPage } from './pages'

type Account = Awaited<ReturnType<typeof requireRole>>

export const badRequest = () => NextResponse.json({ error: 'bad_request' }, { status: 400 })

/** For the routes about one Page: owner or admin, and the Page is theirs. */
export async function withPage(
  request: Request,
  work: (args: { page: MetaPage; body: Record<string, unknown>; account: Account; db: ReturnType<typeof supabaseAdmin> }) => Promise<Response>,
): Promise<Response> {
  try {
    const account = await requireRole('admin')
    const body = (request.method === 'GET'
      ? Object.fromEntries(new URL(request.url).searchParams)
      : await request.json().catch(() => ({}))) as Record<string, unknown>
    const page = (await savedPages(account.supabase, account.accountId)).find((p) => p.page_id === body.page_id)
    if (!page) return badRequest()
    return await work({ page, body, account, db: supabaseAdmin() })
  } catch (err) {
    if (err instanceof MetaApiError) return metaRefused('meta-pages', err)
    return toErrorResponse(err)
  }
}

export async function freshPage(account: Account, page: MetaPage): Promise<MetaPage | undefined> {
  return (await savedPages(account.supabase, account.accountId)).find((p) => p.id === page.id)
}
