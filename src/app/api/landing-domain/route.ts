import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { opensUs, readDomain } from '@/lib/landing/domain'

/** Saves the domain of the landing pages, or checks it again. An empty one takes it off. */
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const domain = await readDomain(request)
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
