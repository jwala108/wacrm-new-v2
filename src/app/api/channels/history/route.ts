import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { bringOldMessages } from '@/lib/channels/history'
import { ChannelError } from '@/lib/channels/send'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaRefused } from '@/lib/whatsapp/phone-tools'

export const maxDuration = 120

/** The older messages of one Instagram or Messenger chat, because somebody asked for them. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { conversation_id } = (await request.json().catch(() => ({}))) as { conversation_id?: unknown }
    const { data: chat } = await supabase.from('conversations')
      .select('id, channel, contact_id, contact:contacts(instagram_id, messenger_id, meta_page_id)')
      .eq('id', String(conversation_id)).eq('account_id', accountId).neq('channel', 'whatsapp').maybeSingle()
    if (!chat) return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    return NextResponse.json({ added: await bringOldMessages(supabaseAdmin(), accountId, chat as never) })
  } catch (err) {
    if (err instanceof ChannelError) return NextResponse.json({ error: 'channel', message: err.message }, { status: 409 })
    if (err instanceof MetaApiError) return metaRefused('channels/history', err)
    return toErrorResponse(err)
  }
}
