// Shapes of the calling pages, shared by server and browser. No provider here.

export type CallStatus = 'calling' | 'connected' | 'no_answer' | 'busy' | 'failed' | 'lost'

export interface CallModel {
  id: string
  name: string
  about: string
  /** Rupees a minute. */
  price: number
  has_sample: boolean
  max_minutes: number
}

export interface CallRow {
  id: string
  contactId: string | null
  lead: string | null
  at: string
  model: string
  status: CallStatus
  minutes: number
  charge: number
  summary: string | null
  interest: string | null
  recorded: boolean
  transcript: { who: 'agent' | 'lead'; text: string }[] | null
}

export interface CallSettings {
  model_id: string | null
  language: 'hi' | 'en'
  business: string
  opening: string
  script: string
  call_from: string
  call_to: string
}
export const NO_SETTINGS: CallSettings = { model_id: null, language: 'hi', business: '', opening: '', script: '', call_from: '10:00', call_to: '19:00' }

export interface CallingAnswer {
  models: CallModel[]
  settings: CallSettings
  number: string | null
  balance: number
  held: number
  month: { minutes: number; charge: number }
  calls: CallRow[]
  money: { id: number; amount: number; kind: 'online' | 'hand'; created_at: string }[]
  /** They can fill the balance by themselves. */
  canPay: boolean
}

export interface LeadCalls {
  /** The client has set up calling. */
  ready: boolean
  /** Null: nobody asked. False: no calls to this number. */
  mayCall: boolean | null
  model: string | null
  price: number
  calls: CallRow[]
}

/** Whole rupees somebody may pay in one go; the same as in call_recharges. */
export const RECHARGE = { min: 100, max: 500_000, usual: [500, 1000, 2000, 5000] }
export const readRecharge = (amount: unknown): number | null =>
  Number.isInteger(amount) && (amount as number) >= RECHARGE.min && (amount as number) <= RECHARGE.max ? (amount as number) : null

/** Rupees with at most two decimals, or null. */
export const readRupees = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && value >= min && value <= max && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : null

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** What a settings form sent: only the fields that are there. Null when one is wrong. */
export function readSettings(body: unknown): Partial<CallSettings> | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const out: Partial<CallSettings> = {}
  for (const [key, max] of [['business', 80], ['opening', 300], ['script', 8000]] as const) {
    if (b[key] === undefined) continue
    if (typeof b[key] !== 'string' || (b[key] as string).length > max) return null
    out[key] = (b[key] as string).trim()
  }
  for (const key of ['call_from', 'call_to'] as const) {
    if (b[key] === undefined) continue
    if (typeof b[key] !== 'string' || !TIME.test(b[key] as string)) return null
    out[key] = b[key] as string
  }
  if (b.language !== undefined) {
    if (b.language !== 'hi' && b.language !== 'en') return null
    out.language = b.language
  }
  return Object.keys(out).length ? out : null
}
