import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** GET ?model=…: how a model sounds. */
export async function GET(request: Request) {
  try {
    await getCurrentAccount()
    const id = new URL(request.url).searchParams.get('model')
    const { data, error } = isUuid(id)
      ? await supabaseAdmin().from('call_models').select('sample').eq('id', id).maybeSingle()
      : { data: null, error: null }
    if (error) throw error
    const sample = /^data:(audio\/\w+);base64,(.+)$/.exec(data?.sample ?? '')
    if (!sample) return NextResponse.json({ error: 'not found' }, { status: 404 })
    return new Response(new Uint8Array(Buffer.from(sample[2], 'base64')), { headers: { 'Content-Type': sample[1], 'Cache-Control': 'private, max-age=300' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
