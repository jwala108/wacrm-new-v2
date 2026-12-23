import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isPushEndpoint } from '@/lib/push/endpoint'
import { vapidKeys } from '@/lib/push/send'

/** The public key the browser needs to subscribe. */
export async function GET() {
  try {
    await getCurrentAccount()
    const { publicKey } = await vapidKeys(supabaseAdmin())
    return NextResponse.json({ publicKey })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Remember this device for the signed-in person. */
export async function POST(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as {
      endpoint?: unknown
      keys?: { p256dh?: unknown; auth?: unknown }
    } | null
    const p256dh = body?.keys?.p256dh
    const auth = body?.keys?.auth
    if (!isPushEndpoint(body?.endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') {
      return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 })
    }
    // Same browser, other person: the device moves to whoever is signed in.
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .upsert({ user_id: userId, endpoint: body.endpoint, p256dh, auth }, { onConflict: 'endpoint' })
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
    if (typeof body?.endpoint !== 'string') {
      return NextResponse.json({ error: 'endpoint is required' }, { status: 400 })
    }
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', body.endpoint)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
