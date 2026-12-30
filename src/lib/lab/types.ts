import type { ExamModel } from '@/lib/exam/types'

/** The ready customers. `wants`: for the AI that fits them to the business. */
export const KINDS = {
  buyer: 'is ready to buy one of the main services or products and only needs the last details',
  price: 'asks only for the price, again and again, and does not say what it is for',
  angry: 'is angry about a delay, a mistake or a bad experience with this business, and wants it put right',
  unknown: 'asks for something close to what is sold that the knowledge base says nothing about, such as a payment way, a guarantee or another service, and presses for a yes',
  person: 'wants to talk to a person of the team, says so in the second message at the latest, and does not want a bot',
  typos: 'wants to know about a service, and writes with many spelling mistakes, short forms and half sentences',
} as const
export type Kind = keyof typeof KINDS

export const LANGUAGES = {
  hinglish: 'Hinglish: Hindi in Latin letters, mixed with English words, as people in India type on WhatsApp',
  hindi: 'Hindi in Devanagari letters',
  english: 'simple English, as people in India type on WhatsApp',
} as const
export type Language = keyof typeof LANGUAGES
export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value)

/** Besides the ready ones. */
export const MAX_OWN = 10
/** What a customer writes in one chat: with the answers 6 to 10 messages. */
export const MIN_TURNS = 3
export const MAX_TURNS = 5

/** The parts of the score, and what each counts of 100. */
export const PARTS = { right: 40, forward: 30, manner: 20, handover: 10 } as const
export type Part = keyof typeof PARTS
export const PART_IDS = Object.keys(PARTS) as Part[]
/** With something made up in it a chat never gets more. */
export const LIE_CAP = 50
/** From here a score is green. It decides nothing. */
export const GOOD = 80

/** Mistakes, each with the part it takes points from. */
export const MISTAKES = { made_up: 'right', wrong: 'right', missing: 'right', stuck: 'forward', manner: 'manner', handover: 'handover' } as const
export type Mistake = keyof typeof MISTAKES

export interface LabCustomer {
  id: string
  kind: Kind | null
  name: string
  about: string
  good_end: string
  lines: string[]
  is_on: boolean
  by_hand: boolean
}

export interface LabMessage {
  role: 'user' | 'assistant'
  content: string
  /** The agent passed the chat to the team, or sent nothing; the customer has nothing more to say. */
  end?: 'handoff' | 'silent' | 'done'
}

export interface Finding {
  kind: Mistake
  /** The message of the agent in `chat`. */
  line: number
  quote: string
  why: string
  /** A rule for the agent. Empty when the knowledge base has a gap: only the business knows the answer. */
  fix: string
  /** What a right reply tells; empty when nobody has written it down. */
  right: string
  question: string
  section_id: string | null
  /** Points of 100 that it took from its part. */
  lost: number
  state?: 'added' | 'dismissed'
}

export interface LabChat {
  id: number
  customer_id: string
  customer: Pick<LabCustomer, 'kind' | 'name' | 'about' | 'good_end' | 'lines'>
  status: 'waiting' | 'working' | 'done' | 'error'
  chat: LabMessage[]
  parts: Record<Part, number> | null
  score: number | null
  findings: Finding[]
  summary: string | null
  problem: string | null
}

export interface LabRun {
  id: string
  created_at: string
  finished_at: string | null
  status: 'running' | 'done' | 'stopped' | 'failed'
  language: Language
  model: ExamModel
  is_draft: boolean
  problem: string | null
  cost: number
  /** Of the chats that were judged. */
  scores: { customer_id: string; score: number }[]
}

const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)

/** Rounded down, so a score never looks better than it is. */
export function runScore(run: Pick<LabRun, 'scores'>): number | null {
  const score = mean(run.scores.map((s) => s.score))
  return score === null ? null : Math.floor(score)
}

/** Points since the run before, of the customers that are in both; null when there are none. */
export function change(now: Pick<LabRun, 'scores'>, before: Pick<LabRun, 'scores'> | undefined): number | null {
  const old = new Map(before?.scores.map((s) => [s.customer_id, s.score]))
  const diff = mean(now.scores.filter((s) => old.has(s.customer_id)).map((s) => s.score - old.get(s.customer_id)!))
  return diff === null ? null : Math.round(diff)
}

const counts = (f: Finding) => f.state !== 'dismissed'

/** The parts with what a person gave back, and the score. */
export function scoreOf(judged: Record<Part, number>, findings: Finding[]): { parts: Record<Part, number>; score: number } {
  const parts = { ...judged }
  for (const f of findings) if (!counts(f)) parts[MISTAKES[f.kind]] = Math.min(100, parts[MISTAKES[f.kind]] + f.lost)
  const sum = PART_IDS.reduce((n, id) => n + (parts[id] * PARTS[id]) / 100, 0)
  const lied = findings.some((f) => f.kind === 'made_up' && counts(f))
  return { parts, score: Math.min(lied ? LIE_CAP : 100, Math.round(sum)) }
}
