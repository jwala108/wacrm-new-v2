import type { ChatMessage } from './types'

/**
 * The text to retrieve knowledge against: the most recent customer
 * (`user`) turn in the conversation context. Falls back to the last
 * message of any role, then empty string. Shared by the draft route and
 * the auto-reply bot so both query the knowledge base the same way.
 */
export function latestUserMessage(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].content
  }
  return messages.length > 0 ? messages[messages.length - 1].content : ''
}

/**
 * The last few customer turns joined, newest first. A short reply such as
 * "yes, how much?" only finds the right service together with what the
 * customer said before it.
 */
export function recentCustomerText(messages: ChatMessage[], turns = 3): string {
  const recent = messages
    .filter((m) => m.role === 'user')
    .slice(-turns)
    .reverse()
    .map((m) => m.content)
  return recent.length > 0 ? recent.join('\n') : latestUserMessage(messages)
}
