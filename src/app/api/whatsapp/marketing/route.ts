import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { connectedNumber, keepMessagesAsWritten, marketingReady, metaRefused, notConnected } from '@/lib/whatsapp/phone-tools'

/** Send marketing messages through Meta's own marketing route, or stop doing so. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const { on } = (await request.json().catch(() => ({}))) as { on?: unknown }
    if (typeof on !== 'boolean') return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    if (on) {
      const number = await connectedNumber(supabaseAdmin(), accountId)
      if (!number?.wabaId) return notConnected()
      try {
        if (!(await marketingReady(number.token, number.wabaId))) {
          return NextResponse.json({ error: 'terms' }, { status: 409 })
        }
        await keepMessagesAsWritten(number.token, number.wabaId)
      } catch (err) {
        return metaRefused('whatsapp/marketing', err)
      }
    }
    const { error } = await supabaseAdmin().from('whatsapp_config').update({ marketing_route: on }).eq('account_id', accountId)
    if (error) throw new Error(error.message)
    await logTeam(accountId, userId, 'Data', on ? 'marketing_on' : 'marketing_off')
    return NextResponse.json({ on })
  } catch (err) {
    return toErrorResponse(err)
  }
}
