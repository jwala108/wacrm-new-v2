import vm from 'node:vm'

import { SHORT_WORDS, type CheckResult, type Extra } from './types'

/** What the agent did with one question. */
export interface Given {
  text: string
  handoff: boolean
  silent: boolean
  ms: number
  cost: number | null
  /** The agent wrote something before this, in the same exam. */
  spoke?: boolean
}

const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const words = (text: string) => plain(text).replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

export const isShort = (text: string) => words(text).length <= SHORT_WORDS && text.length <= SHORT_WORDS * 10

/** Shared words of two texts, 0 to 100 (ROUGE-1, F1). */
export function wordMatch(a: string, b: string): number {
  const [x, y] = [words(a), words(b)]
  if (!x.length || !y.length) return 0
  const left = new Map<string, number>()
  for (const w of x) left.set(w, (left.get(w) ?? 0) + 1)
  let same = 0
  for (const w of y) {
    const n = left.get(w) ?? 0
    if (n > 0) {
      same++
      left.set(w, n - 1)
    }
  }
  return Math.round((200 * same) / (x.length + y.length))
}

/** A pattern somebody typed in: it may not hold up the server. Null: not a pattern, or too slow. */
export function matches(pattern: string, text: string): boolean | null {
  try {
    return vm.runInNewContext('new RegExp(p, "iu").test(s)', { p: pattern, s: text.slice(0, 5_000) }, { timeout: 200 }) as boolean
  } catch {
    return null
  }
}

/** Split at commas, but not at the one in 4,000. */
const listed = (value: string) => value.split(/\n|(?<!\d),|,(?!\d)/).map(plain).filter(Boolean)

/** The checks a model has to answer. */
export const JUDGED: Partial<Record<Extra['type'], (value: string) => string>> = {
  rule: (value) => value,
  refuses: () => 'The agent refuses, or says that it cannot help with this.',
  refuses_not: () => 'The agent does not refuse and does not avoid the question.',
}

/** One check that needs no model; null for one that does. */
export function checkExtra({ type, value }: Extra, given: Given, rightAnswer: string): Omit<CheckResult, 'id'> | null {
  const text = plain(given.text)
  const number = Number(value)
  const say = (ok: boolean, why: string) => ({ ok, why: ok ? '' : why })
  switch (type) {
    case 'contains_all': {
      const missing = listed(value).filter((w) => !text.includes(w))
      return say(missing.length === 0, `Not in the answer: ${missing.join(', ')}`)
    }
    case 'contains_any':
      return say(listed(value).some((w) => text.includes(w)), `None of these is in the answer: ${listed(value).join(', ')}`)
    case 'contains_none': {
      const found = listed(value).filter((w) => text.includes(w))
      return say(found.length === 0, `In the answer: ${found.join(', ')}`)
    }
    case 'equals':
      return say(text === plain(value), 'The answer is not exactly this text')
    case 'starts':
      return say(text.startsWith(plain(value)), `The answer does not start with "${value}"`)
    case 'regex':
    case 'regex_not': {
      const found = matches(value, given.text)
      if (found === null) return { ok: false, why: `The pattern ${value} cannot be used` }
      return say(found === (type === 'regex'), found ? `The answer matches the pattern ${value}` : `The answer does not match the pattern ${value}`)
    }
    case 'similar': {
      const share = wordMatch(given.text, rightAnswer)
      return say(share >= number, `${share}% of the words are the same as in the right answer, ${number}% wanted`)
    }
    case 'words_max':
      return say(words(given.text).length <= number, `${words(given.text).length} words, ${number} at most`)
    case 'words_min':
      return say(words(given.text).length >= number, `${words(given.text).length} words, at least ${number} wanted`)
    case 'seconds':
      return say(given.ms <= number * 1000, `Took ${(given.ms / 1000).toFixed(1)} seconds, ${number} at most`)
    case 'cost':
      return say((given.cost ?? 0) <= number, `Cost ₹${(given.cost ?? 0).toFixed(3)}, ₹${number} at most`)
    case 'link':
      return say(/https?:\/\/|www\./i.test(given.text), 'There is no link in the answer')
    case 'hands_over':
      return say(given.handoff, 'The agent did not pass the chat to the team')
    case 'hands_not':
      return say(!given.handoff, 'The agent passed the chat to the team')
    case 'silent':
      return say(given.silent, 'The agent sent a message')
    default:
      return null
  }
}
