import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { pageToken, type MetaPage } from '@/lib/meta-pages/pages'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import type { ChannelEvent, FileKind, PageChannel } from './events'
import { save } from './inbound'
import { ChannelError } from './send'

/** Meta tells no more than the newest 20 messages of a chat. */
const NEWEST = 20
const SAME_MS = 5000

interface OldFile { mime_type?: string; image_data?: { url?: string }; video_data?: { url?: string }; file_url?: string }
export interface OldMessage {
  id: string
  created_time: string
  from?: { id?: string }
  message?: string
  attachments?: { data?: OldFile[] }
}

const kindOf = (file: OldFile): FileKind =>
  file.image_data ? 'image' : file.video_data ? 'video' : (/^(image|video|audio)\//.exec(file.mime_type ?? '')?.[1] as FileKind | undefined) ?? 'document'

/** As the messages that come in by themselves look. */
export function readOld(message: OldMessage, person: string): ChannelEvent {
  const files = (message.attachments?.data ?? []).flatMap((file) => {
    const url = file.image_data?.url ?? file.video_data?.url ?? file.file_url
    return url ? [{ kind: kindOf(file), url }] : []
  })
  return {
    person, mid: message.id, at: new Date(message.created_time), ours: message.from?.id !== person,
    text: message.message || (files.length ? null : '[Unsupported message]'), files, about: null, replyTo: null, referral: null,
  }
}

/** Not here yet, going by the id, or by the same words at the same time. */
export function isNew(event: ChannelEvent, here: { message_id: string | null; content_text: string | null; created_at: string }[]): boolean {
  return !here.some((m) => m.message_id === event.mid
    || (m.content_text === event.text && Math.abs(Date.parse(m.created_at) - event.at.getTime()) < SAME_MS))
}

/** Brings the older messages of this one chat. Returns how many came. */
export async function bringOldMessages(
  db: SupabaseClient,
  accountId: string,
  conversation: { id: string; channel: PageChannel; contact_id: string; contact: { instagram_id: string | null; messenger_id: string | null; meta_page_id: string | null } },
): Promise<number> {
  const { channel, contact } = conversation
  const person = channel === 'instagram' ? contact.instagram_id : contact.messenger_id
  const { data: page } = await db.from('meta_pages').select('*').eq('account_id', accountId).eq('page_id', contact.meta_page_id ?? '').maybeSingle<MetaPage>()
  const own = page && person && await metaToken(db, accountId)
  if (!own) throw new ChannelError('The Facebook Page of this chat is not connected.')
  const token = await pageToken(own, page.page_id)
  const found = await metaCall(token, `${page.page_id}/conversations?platform=${channel}&user_id=${encodeURIComponent(person)}&fields=${encodeURIComponent(
    `messages.limit(${NEWEST}){id,created_time,from,message,attachments}`)}`) as { data?: { messages?: { data?: OldMessage[] } }[] }
  const events = (found.data?.[0]?.messages?.data ?? []).map((message) => readOld(message, person)).reverse()

  const [{ data: here }, { data: needs }] = await Promise.all([
    db.from('messages').select('message_id, content_text, created_at').eq('conversation_id', conversation.id)
      .gte('created_at', new Date(Math.min(...events.map((e) => e.at.getTime()), Date.now()) - SAME_MS).toISOString()),
    db.from('needs_you').select('id').eq('contact_id', conversation.contact_id).is('resolved_at', null),
  ])
  const desk = { db, page, channel, userId: await resolveAuditUserId(db, accountId), token: async () => token }
  let added = 0
  for (const event of events.filter((e) => isNew(e, here ?? []))) {
    if (await save(desk, conversation.id, event, event.ours ? { sender_type: 'agent', status: 'sent' } : { sender_type: 'customer', status: 'delivered' })) added++
  }
  // An old answer of the team does not settle what waits today.
  if (needs?.length) await db.from('needs_you').update({ resolved_at: null }).in('id', needs.map((n) => n.id))
  await db.from('conversations').update({ old_read_at: new Date().toISOString() }).eq('id', conversation.id)
  return added
}
