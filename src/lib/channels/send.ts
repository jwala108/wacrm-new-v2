import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { pageToken } from '@/lib/meta-pages/pages'
import { resolveMetaMediaLink } from '@/lib/storage/media-access'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import type { MessageAbout } from '@/types'
import type { FileKind, PageChannel } from './events'

/** The longest text Meta takes in one message. */
export const TEXT_LIMIT: Record<PageChannel, number> = { instagram: 1000, messenger: 2000 }

const HOUR = 3_600_000

/** Why a message cannot go out, in words for the person writing. */
export class ChannelError extends Error {}

/** Cuts a long answer at line ends, else at spaces. */
export function splitText(text: string, limit: number): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const head = rest.slice(0, limit)
    const cut = [head.lastIndexOf('\n'), head.lastIndexOf(' ')].find((at) => at > limit / 2) ?? limit
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return rest ? [...parts, rest] : parts
}

/**
 * Meta lets a business answer for 24 hours after the last message. A person,
 * never a bot, may answer for 7 days with the "human agent" mark.
 */
export function windowMark(lastMessageAt: string | null, byPerson: boolean, now = Date.now()): Record<string, string> {
  const hours = lastMessageAt ? (now - Date.parse(lastMessageAt)) / HOUR : Infinity
  if (hours < 24) return { messaging_type: 'RESPONSE' }
  if (byPerson && hours < 7 * 24) return { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
  throw new ChannelError(
    lastMessageAt
      ? 'Meta allows an answer only within 7 days of the last message. It opens again when they write.'
      : 'They never sent a message here, only comments. Answer one of the comments.',
  )
}

interface Target {
  accountId: string
  conversationId: string
  channel: PageChannel
  contact: { instagram_id?: string | null; messenger_id?: string | null; meta_page_id?: string | null }
}

export interface ChannelMessage {
  text?: string | null
  file?: { kind: FileKind; url: string; name?: string | null }
  /** The comment to answer: under the post, or with a private message. */
  comment?: { about: Extract<MessageAbout, { kind: 'comment' }>; privately: boolean; button?: { title: string; url: string } }
  /** Written by a team member, not by the bot. */
  byPerson: boolean
}

export interface SentPart {
  mid: string
  text: string | null
  file?: ChannelMessage['file']
  about?: MessageAbout
}

/** Sends one message, in as many parts as Meta needs. `onSent` runs after each. */
export async function sendOnChannel(
  db: SupabaseClient,
  { accountId, conversationId, channel, contact }: Target,
  { text, file, comment, byPerson }: ChannelMessage,
  onSent: (part: SentPart) => Promise<void>,
): Promise<void> {
  const person = channel === 'instagram' ? contact.instagram_id : contact.messenger_id
  const pageId = contact.meta_page_id
  if (!person || !pageId) throw new ChannelError('This person has no Instagram or Messenger chat with you.')
  // The Page must still be this account's own.
  const { data: page } = await db.from('meta_pages').select('page_id').eq('account_id', accountId).eq('page_id', pageId).maybeSingle()
  const own = page && await metaToken(db, accountId)
  if (!own) throw new ChannelError('The Facebook Page of this chat is not connected.')
  const token = await pageToken(own, pageId)

  if (comment) {
    if (file || !text) throw new ChannelError('A comment can only be answered with text.')
    const { about, privately, button } = comment
    if (privately) {
      const reply = (message: Record<string, unknown>) =>
        metaCall(token, `${pageId}/messages`, 'POST', { recipient: { comment_id: about.id }, message })
      const written = button ? `${text}\n\n${button.title}: ${button.url}` : text
      const sent = button
        ? await reply({
            attachment: { type: 'template', payload: { template_type: 'button', text, buttons: [{ type: 'web_url', ...button }] } },
          }).catch((err) => {
            // Refused with the button: the link goes in the text.
            if (err instanceof MetaApiError && err.code !== 190) return reply({ text: written })
            throw err
          })
        : await reply({ text })
      return onSent({ mid: String(sent.message_id), text: written })
    }
    // Instagram takes answers only under the first comment of a thread.
    const sent = channel === 'instagram'
      ? await metaCall(token, `${about.parent_id ?? about.id}/replies`, 'POST', { message: text })
      : await metaCall(token, `${about.id}/comments`, 'POST', { message: text })
    return onSent({ mid: String(sent.id), text, about: { ...about, id: String(sent.id), parent_id: about.parent_id ?? about.id } })
  }

  const { data: last } = await db.from('messages').select('created_at')
    .eq('conversation_id', conversationId).eq('sender_type', 'customer')
    .or('about.is.null,about->>kind.neq.comment')
    .order('created_at', { ascending: false }).limit(1)
  const mark = windowMark(last?.[0]?.created_at ?? null, byPerson)
  const send = async (message: Record<string, unknown>) => {
    const sent = await metaCall(token, `${pageId}/messages`, 'POST', { recipient: { id: person }, ...mark, message })
    return String(sent.message_id)
  }
  for (const part of splitText(text ?? '', TEXT_LIMIT[channel])) {
    await onSent({ mid: await send({ text: part }), text: part })
  }
  if (file) {
    const url = await resolveMetaMediaLink(file.url, accountId)
    const type = file.kind === 'document' ? 'file' : file.kind
    await onSent({ mid: await send({ attachment: { type, payload: { url } } }), text: null, file })
  }
}

/**
 * Saves a sent part. Meta reports our own messages back to us, so the row
 * may be there already, saved as if written in Meta's app.
 */
export async function saveSent(
  db: SupabaseClient,
  conversationId: string,
  part: SentPart,
  from: Record<string, unknown>,
): Promise<string> {
  const { data, error } = await db.from('messages').upsert({
    conversation_id: conversationId,
    content_type: part.file?.kind ?? 'text',
    content_text: part.text ?? part.file?.name ?? null,
    media_url: part.file?.url ?? null,
    about: part.about ?? null,
    message_id: part.mid,
    status: 'sent',
    ...from,
  }, { onConflict: 'conversation_id,message_id' }).select('id').single()
  if (error) throw new Error(`Sent, but not saved here: ${error.message}`)
  const now = new Date().toISOString()
  await db.from('conversations')
    .update({ last_message_text: part.text || part.file?.name || `[${part.file?.kind}]`, last_message_at: now, updated_at: now })
    .eq('id', conversationId)
  return data.id
}

/** A text of the bot. False when this chat is on WhatsApp, and nothing was sent. */
export async function botTextOnChannel(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string; text: string; aiGenerated?: boolean },
): Promise<string | false> {
  const { data } = await db.from('conversations').select('channel, contact:contacts(*)')
    .eq('id', args.conversationId).eq('account_id', args.accountId).eq('contact_id', args.contactId).maybeSingle()
  if (!data?.channel || data.channel === 'whatsapp') return false
  const contact = data.contact as unknown as Target['contact'] & { blocked_at?: string | null }
  if (contact.blocked_at) throw new ChannelError('This person is blocked.')
  let mid = ''
  await sendOnChannel(db, { ...args, channel: data.channel, contact }, { text: args.text, byPerson: false }, async (part) => {
    mid = part.mid
    await saveSent(db, args.conversationId, part, { sender_type: 'bot', ai_generated: args.aiGenerated ?? false })
  })
  return mid
}
