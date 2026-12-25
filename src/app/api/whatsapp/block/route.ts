import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { connectedNumber, metaRefused, notConnected, setBlocked } from '@/lib/whatsapp/phone-tools'
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity'

/** Block or unblock one person. Everybody who writes to customers may block, admins unblock. */
export async function POST(request: Request) {
  try {
    const { contact_id, blocked } = (await request.json().catch(() => ({}))) as { contact_id?: unknown; blocked?: unknown }
    if (typeof contact_id !== 'string' || typeof blocked !== 'boolean') {
      return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    }
    const { supabase, accountId, userId } = await requireRole(blocked ? 'agent' : 'admin')

    // Read with the person's own rights: an agent blocks only leads they see.
    const [{ data: contact }, number] = await Promise.all([
      supabase.from('contacts').select('id, name, phone, wa_user_id').eq('id', contact_id).eq('account_id', accountId).maybeSingle(),
      connectedNumber(supabaseAdmin(), accountId),
    ])
    if (!contact) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    if (!number) return notConnected()
    const target = resolveContactSendTarget(contact)
    if (!target) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

    try {
      await setBlocked(number.token, number.phoneId, target.target, blocked)
    } catch (err) {
      return metaRefused('whatsapp/block', err)
    }
    const { error } = await supabaseAdmin()
      .from('contacts')
      .update({ blocked_at: blocked ? new Date().toISOString() : null, blocked_by: blocked ? userId : null })
      .eq('id', contact.id)
    if (error) throw new Error(error.message)
    await logTeam(accountId, userId, 'Leads', blocked ? 'lead_blocked' : 'lead_unblocked', { lead: contact.name || contact.phone || '?' })
    return NextResponse.json({ blocked })
  } catch (err) {
    return toErrorResponse(err)
  }
}
