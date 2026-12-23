import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'

/** The test transcript the browser sent, bounded like a live chat.
 *  Null when the body has no message list at all. */
export function readPlaygroundMessages(body: unknown): ChatMessage[] | null {
  const raw = (body as { messages?: unknown } | null)?.messages
  if (!Array.isArray(raw)) return null
  return raw
    .filter(
      (m: unknown): m is ChatMessage =>
        !!m &&
        typeof m === 'object' &&
        ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
        typeof (m as ChatMessage).content === 'string' &&
        (m as ChatMessage).content.trim().length > 0
    )
    .map(({ role, content }) => ({ role, content: content.slice(0, 4000) }))
    .slice(-aiContextMessageLimit())
}
