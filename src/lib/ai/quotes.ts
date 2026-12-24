import type { ChatMessage } from './types'

// No server code here: the browser uses this too.

/** Lowercase words only, so punctuation and spacing never decide a match. */
export function normalizeQuote(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
}

/** True when `quote` really appears inside one customer message. */
export function isRealQuote(quote: string, messages: ChatMessage[]): boolean {
  const wanted = normalizeQuote(quote)
  if (!wanted) return false
  return messages.some(
    (m) => m.role === 'user' && ` ${normalizeQuote(m.content)} `.includes(` ${wanted} `)
  )
}

/** The JSON object in a model answer, tolerant of code fences and chatter. */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value = JSON.parse(raw.slice(start, end + 1))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}
