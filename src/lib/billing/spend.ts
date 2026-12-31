// Shapes and sums of Settings > Billing and usage, shared by server and page.

import type { Bill } from './bills'

/** One day of one kind, see spend_rows() in migration 192. */
export interface SpendRow {
  account_id: string
  day: string
  part: 'whatsapp' | 'ai' | 'calling'
  /** WhatsApp: marketing, utility, … AI: what it was used for. Calling: the model; it counts minutes. */
  kind: string
  free: boolean
  count: number
  cost: number
  /** Of `count`, those whose price is not known; they are not in `cost`. */
  unpriced: number
}

export const PERIODS = ['month', 'last', 'week'] as const
export type Period = (typeof PERIODS)[number]

export interface Limits {
  total: number | null
  whatsapp: number | null
  ai: number | null
  alert_at: number[]
  whatsapp_stop: boolean
  ai_stop: boolean
}
export const NO_LIMITS: Limits = { total: null, whatsapp: null, ai: null, alert_at: [75, 90, 100], whatsapp_stop: false, ai_stop: false }

export interface Spending {
  from: string
  to: string
  rows: SpendRow[]
  /** The same days of the month before; only for this month. */
  before: { from: string; to: string; cost: number } | null
  limits: Limits & { whatsapp_stopped: boolean; ai_stopped: boolean }
  details: {
    sources: { source: 'broadcast' | 'drip' | 'date' | 'ai' | 'team' | 'auto'; charged: number; cost: number }[]
    top: { source: 'broadcast' | 'drip'; name: string; cost: number }[]
    /** `billed`: on the monthly AI bill, not paid by the client's own key. */
    models: { model: string; tokens: number; read: number; cost: number | null; told: boolean; billed: boolean }[]
    /** Only what is billed. */
    jobs: { mode: string; count: number; tokens: number; cost: number }[]
    exams: number
    chats: number
  }
  whatsapp: { connected: boolean; syncedAt: string | null }
  /** Where the AI company shows its own bill, when we know the company. */
  aiBill: string | null
  /** The chatbot runs on the client's own key. */
  ownKey: boolean
  /** The monthly AI bill: what this month has until now, and the bills made. */
  monthly: { month: string; chatbot: number; calling: number; bills: Bill[]; canPay: boolean; stopped: boolean }
}

const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)

/** First and last day of a period, `today` being the account's own day. */
export function periodDays(period: Period, today: string): { from: string; to: string; before: { from: string; to: string } | null } {
  const [y, month, d] = today.split('-').map(Number)
  const m = month - 1
  if (period === 'week') return { from: day(y, m, d - 6), to: today, before: null }
  if (period === 'last') return { from: day(y, m - 1, 1), to: day(y, m, 0), before: null }
  // The month before may be shorter.
  const end = day(y, m - 1, d) < day(y, m, 1) ? day(y, m - 1, d) : day(y, m, 0)
  return { from: day(y, m, 1), to: today, before: { from: day(y, m - 1, 1), to: end } }
}

export function daysBetween(from: string, to: string): string[] {
  const days: string[] = []
  for (let at = Date.parse(from); at <= Date.parse(to); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10))
  return days
}

export function add(rows: SpendRow[], keep: (row: SpendRow) => boolean = () => true): { count: number; cost: number; unpriced: number } {
  const sum = { count: 0, cost: 0, unpriced: 0 }
  for (const r of rows) {
    if (!keep(r)) continue
    sum.count += r.count
    sum.cost += r.cost
    sum.unpriced += r.unpriced
  }
  return sum
}

/** Limits as somebody typed them, or null when something is not a limit. */
export function readLimits(body: unknown): Limits | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const money = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 1_000_000_000)
  if (!money(b.total) || !money(b.whatsapp) || !money(b.ai)) return null
  if (!Array.isArray(b.alert_at) || typeof b.whatsapp_stop !== 'boolean' || typeof b.ai_stop !== 'boolean') return null
  return {
    total: b.total as number | null,
    whatsapp: b.whatsapp as number | null,
    ai: b.ai as number | null,
    alert_at: NO_LIMITS.alert_at.filter((x) => (b.alert_at as unknown[]).includes(x)),
    whatsapp_stop: b.whatsapp_stop,
    ai_stop: b.ai_stop,
  }
}

const RUPEES = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const WHOLE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
/** Small AI costs would all read ₹0.00. */
export const rupees = (n: number) => (n > 0 && n < 0.01 ? `< ${RUPEES.format(0.01)}` : RUPEES.format(n))
export const wholeRupees = (n: number) => WHOLE.format(n)
