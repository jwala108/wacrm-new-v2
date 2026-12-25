import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { savedPages } from '@/lib/meta-pages/pages'
import { KEPT_DAYS, syncLeads } from '@/lib/meta-pages/sync-leads'

export const maxDuration = 300

/** Brings in the older leads Meta still has. Nobody is told or written to. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { page_id?: unknown }
    const page = (await savedPages(supabase, accountId)).find((p) => p.page_id === body.page_id)
    if (!page?.leads_on) return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    const added = await syncLeads(supabaseAdmin(), page, KEPT_DAYS)
    const after = (await savedPages(supabase, accountId)).find((p) => p.id === page.id)
    return NextResponse.json({ added, page: after })
  } catch (err) {
    return toErrorResponse(err)
  }
}
