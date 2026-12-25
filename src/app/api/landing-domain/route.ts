import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { LANDING_HEADER } from '@/lib/landing/open'
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'

/** Whether the domain opens this app: DNS, hosting and certificate in one look. */
async function opensUs(domain: string): Promise<boolean> {
  try {
    const answer = await pinnedFetch(`https://${domain}/p/-`, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
    return answer.headers.has(LANDING_HEADER)
  } catch {
    return false
  }
}

/** Saves the domain of the landing pages, or checks it again. An empty one takes it off. */
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { domain?: unknown } | null
    const domain = String(body?.domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    const table = supabaseAdmin().from('landing_domains')
    if (!domain) {
      const { error } = await table.delete().eq('account_id', accountId)
      if (error) throw error
      return NextResponse.json({ domain: null })
    }
    const is_ok = await opensUs(domain)
    const { error } = await table.upsert({ account_id: accountId, domain, is_ok })
    if (error?.code === '23514') return NextResponse.json({ error: 'bad_domain' }, { status: 400 })
    if (error?.code === '23505') return NextResponse.json({ error: 'taken' }, { status: 409 })
    if (error) throw error
    return NextResponse.json({ domain, is_ok })
  } catch (err) {
    return toErrorResponse(err)
  }
}
