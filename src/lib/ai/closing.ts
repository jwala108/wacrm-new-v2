import { SILENT_SENTINEL } from './defaults'
import type { ChatMessage } from './types'

/** Longest answer to a message that only closes the chat. */
const MAX_CLOSING_WORDS = 3

const YES_NO_EMOJI = /👍|👌|✅|☑|✔|👎|❌/u

const EMOJI_PARTS =
  /\[Sticker\]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u200d\ufe0f\s]/gu

const TAIL = '(?: (?:sir|ji|bhai|bro|mam|madam|h|hai|he|ha|then))*'

/** Closes the chat, unless it answers a question we just asked. */
const SOFT = new RegExp(
  `^(?:(?:o+k+(?:ay|ey|ie)?)+|k+|hm+|acc?ha|theek|thee?k|thik|sahi|done|ho ga?ya|no|nahi|nhi|ठीक|अच्छा|नहीं|हो गया)${TAIL}(?: है)?$`,
)

/** Closes the chat, whatever we asked. */
const FIRM = new RegExp(
  `^(?:(?:ok(?:ay)? )?(?:thanks|thank ?(?:yo)?u|thnx|thx|dhanyavaa?d|shukriya|by+e?(?: by+e?)?)|no,? thanks|no thank you|(?:i am |i'm |im )?not int(?:e)?rest(?:e)?d|(?:mujhe )?(?:nahi|nhi|nahin) (?:chahiye|chaiye|chahie|karna|krna|karna mujhe|krna mujhe)|no need|नहीं चाहिए|धन्यवाद|शुक्रिया)${TAIL}$`,
)

/** After a link this is news ("I registered"), not the end of the chat. */
const DONE = /^(?:done|ho ga?ya|हो गया)/

const isEmojiOnly = (text: string) => text.replace(EMOJI_PARTS, '') === ''

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(EMOJI_PARTS, ' ')
    .replace(/[.!,…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

/**
 * What the newest customer messages leave to say: 'silent' (only emojis, or
 * a second "ok" after our short answer), 'short' (an "ok", "done" or "not
 * interested") or null for everything else, which gets a normal reply.
 */
export function closingKind(messages: ChatMessage[]): 'silent' | 'short' | null {
  const at = messages.findLastIndex((m) => m.role === 'assistant')
  const newest = messages.slice(at + 1).map((m) => m.content)
  if (at < 0 || newest.length === 0) return null

  // One reply may have been sent in two messages.
  const from = messages.slice(0, at).findLastIndex((m) => m.role === 'user') + 1
  const before = messages.slice(from, at + 1).map((m) => m.content).join('\n')
  const asked = /[?？]/.test(before)
  if (newest.every(isEmojiOnly)) {
    return asked && newest.some((t) => YES_NO_EMOJI.test(t)) ? null : 'silent'
  }

  const said = newest.map(plain).filter(Boolean)
  const firm = said.some((t) => FIRM.test(t))
  if (!said.every((t) => SOFT.test(t) || FIRM.test(t)) || (asked && !firm)) return null
  if (/https?:\/\//.test(before) && said.some((t) => DONE.test(t))) return null
  return !asked && wordCount(before) <= MAX_CLOSING_WORDS ? 'silent' : 'short'
}

export const isClosingLength = (text: string) => wordCount(text) <= MAX_CLOSING_WORDS

export const CLOSING_NOTE =
  'The newest customer message only closes this part of the chat. Answer with one or two everyday words in their language, such as "Okay", "Theek hai" or "No problem", and nothing else: no question, no offer, no "message me anytime". ' +
  `If the instructions say to send nothing here, reply with exactly ${SILENT_SENTINEL} instead.`
