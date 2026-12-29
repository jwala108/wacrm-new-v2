import type { DripMessage } from '@/lib/drip/message'

export const FIRST_REPLY_KINDS = ['text', 'ai', 'template'] as const
export type FirstReplyKind = (typeof FIRST_REPLY_KINDS)[number]

/** A row of first_replies, see migration 196. */
export interface FirstReply {
  id: string
  account_id: string
  stage_id: string
  is_on: boolean
  wait_minutes: number
  /** 0 = Sunday. */
  send_days: number[]
  /** "10:00:00" */
  send_from: string
  send_to: string
  timezone: string
  kind: FirstReplyKind
  body: string
  buttons: string[]
  hint: string
  template: DripMessage | null
  problem: string | null
}

/** After this it could not go inside WhatsApp's 24 hours. */
export const MAX_WAIT_MINUTES = 23 * 60
export const MAX_BODY = 1000
export const MAX_HINT = 500
export const MAX_BUTTON = 20

/** "Hi {name}, …" for one customer; without a name it reads "Hi, …". */
export function withName(text: string, name: string | null | undefined): string {
  const known = name?.trim()
  // A function, so a "$" in a name stays a "$".
  if (known) return text.replaceAll('{name}', () => known)
  return text.replace(/[ \t]*\{name\}/g, '').replace(/^[\s,!.]+/, '')
}
