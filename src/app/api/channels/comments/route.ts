import { NextResponse } from 'next/server'

import { metaToken } from '@/lib/ads/access'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { pageToken } from '@/lib/meta-pages/pages'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaCall, metaRefused, notConnected } from '@/lib/whatsapp/phone-tools'
import type { MessageAbout } from '@/types'

/** Hides, shows or deletes a comment on Instagram or Facebook. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { message_id, action } = (await request.json().catch(() => ({}))) as { message_id?: unknown; action?: unknown }
    // Read as the person, so only a chat they may see.
    const { data: message } = await supabase.from('messages')
      .select('id, about, conversations!inner(account_id, channel, contacts(meta_page_id))')
      .eq('id', String(message_id)).eq('conversations.account_id', accountId).maybeSingle()
    const about = message?.about as MessageAbout | null | undefined
    if (about?.kind !== 'comment' || about.deleted || !['hide', 'show', 'delete'].includes(String(action))) {
      return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    }
    const chat = message!.conversations as unknown as { channel: string; contacts: { meta_page_id: string | null } }
    const { data: page } = await supabase.from('meta_pages').select('page_id').eq('account_id', accountId).eq('page_id', chat.contacts.meta_page_id ?? '').maybeSingle()
    const own = page && await metaToken(supabaseAdmin(), accountId)
    if (!own) return notConnected()
    const token = await pageToken(own, page.page_id)
    if (action === 'delete') {
      await metaCall(token, about.id, 'DELETE')
    } else {
      const hide = action === 'hide'
      await metaCall(token, about.id, 'POST', (about.channel ?? chat.channel) === 'instagram' ? { hide } : { is_hidden: hide })
    }
    const next: MessageAbout = action === 'delete' ? { ...about, deleted: true } : { ...about, hidden: action === 'hide' }
    const { error } = await supabaseAdmin().from('messages')
      .update({ about: next, ...(action === 'delete' ? { content_type: 'text', content_text: '[Comment deleted]', media_url: null } : {}) }).eq('id', message!.id)
    if (error) throw new Error(error.message)
    return NextResponse.json({ about: next })
  } catch (err) {
    if (err instanceof MetaApiError) return metaRefused('channels/comments', err)
    return toErrorResponse(err)
  }
}
