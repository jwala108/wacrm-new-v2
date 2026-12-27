import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { saveResult } from '@/lib/calling/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** What came of a call, from the company that made it. The key in the address belongs to this one call. */
export async function POST(request: Request) {
  const params = new URL(request.url).searchParams
  const [call, key] = [params.get('call'), params.get('key')]
  if (!isUuid(call) || !isUuid(key)) return NextResponse.json({ error: 'not found' }, { status: 404 })
  try {
    const known = await saveResult(supabaseAdmin(), call, key, await request.json().catch(() => null))
    return known ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'not found' }, { status: 404 })
  } catch (err) {
    console.error('[calling result]', call, err)
    return NextResponse.json({ error: 'not saved' }, { status: 500 })
  }
}
