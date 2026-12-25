import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type?: string | null
  content_text: string | null
  media_type?: string | null
}

/** How something the model cannot see or hear appears in the transcript. */
const MEDIA_MARKS: Record<string, string> = {
  image: '[Photo]',
  video: '[Video]',
  audio: '[Voice note]',
  document: '[Document]',
  location: '[Location]',
}
const STICKER_MARK = '[Sticker]'

const MARK_ONLY = new Set([
  MEDIA_MARKS.image,
  MEDIA_MARKS.video,
  MEDIA_MARKS.audio,
  MEDIA_MARKS.document,
  STICKER_MARK,
])

/** One message as the model reads it; '' when there is nothing to read. */
export function messageText(m: DbMessage): string {
  const text = m.content_text?.trim() ?? ''
  // Inbound stickers are stored as images; WhatsApp only sends webp there.
  const mark =
    m.content_type === 'image' && m.sender_type === 'customer' && m.media_type === 'image/webp'
      ? STICKER_MARK
      : MEDIA_MARKS[m.content_type ?? '']
  return mark ? `${mark} ${text}`.trim() : text
}

/**
 * True when the customer's newest messages carry no words at all and the
 * business message before them was already an answer to such messages: they
 * have been asked to write, so asking again would only nag.
 */
export function alreadyAskedToWrite(messages: ChatMessage[]): boolean {
  let i = messages.length - 1
  const skipMarks = () => {
    const from = i
    while (i >= 0 && messages[i].role === 'user' && MARK_ONLY.has(messages[i].content)) i--
    return i < from
  }
  if (!skipMarks()) return false
  const beforeNewest = i
  while (i >= 0 && messages[i].role === 'assistant') i--
  return i < beforeNewest && skipMarks()
}

/**
 * The transcript with the customer's newest message at the end. A reply
 * that was on its way when they wrote is stored after their message, and
 * some providers refuse a chat that ends with the business.
 */
export function newestCustomerLast(messages: ChatMessage[]): ChatMessage[] {
  const at = messages.findLastIndex((m) => m.role === 'user')
  if (at < 0 || at === messages.length - 1) return messages
  return [...messages.slice(0, at), ...messages.slice(at + 1), messages[at]]
}

/**
 * Fetch the last N messages of a conversation and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. Button taps and templates count
 * like any other text; photos, voice notes and the like appear as a mark
 * such as `[Photo]`, followed by the words sent with them.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text, media_type')
    .eq('conversation_id', conversationId)
    .neq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  return ((data ?? []) as DbMessage[])
    .reverse()
    .map((m): ChatMessage => ({
      role: m.sender_type === 'customer' ? 'user' : 'assistant',
      content: messageText(m),
    }))
    .filter((m) => m.content)
}
