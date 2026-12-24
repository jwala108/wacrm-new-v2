import type { Heat } from '@/lib/ai/lead-score'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { LeadSource } from '@/lib/contacts/lead-source'

export const BOARD_RANGES = [1, 7, 30, 90] as const
export type BoardRange = (typeof BOARD_RANGES)[number]
const DEFAULT_RANGE: BoardRange = 7

/** What a chat needs from us, one thing per chat. Also inbox filters. */
export const NEEDS = ['reply', 'help', 'late', 'failed'] as const
export type Need = (typeof NEEDS)[number]

export interface BoardSetup {
  whatsappConnected: boolean
  hasContacts: boolean
  hasApprovedTemplate: boolean
  memberCount: number
  hasConversations: boolean
}

export interface BoardStatus {
  whatsapp: { connected: boolean; messagedFirst: number }
  bot: { on: boolean; lastAt: string | null; failed: number; hours: number[] }
  meta: { on: boolean; lastAt: string | null; failed: number; days: number[] }
  followUps: { on: boolean; problem: string | null; sent: number; left: number; nextAt: string | null }
}

export interface SourceResult {
  source: LeadSource
  won: number
  talking: number
  lost: number
}

export interface ScoreResult {
  heat: Heat
  won: number
  talking: number
  lost: number
}

/** From `dashboard_board()` (migration 092). */
export interface Board {
  /** From `lead_source_results()` (migration 094). */
  sourceResults: SourceResult[]
  /** From `lead_score_results()` (migration 095). */
  scoreResults: ScoreResult[]
  days: BoardRange
  /** When each bar of the period starts, in the viewer's time. */
  bars: string[]
  status: BoardStatus
  funnel: {
    stages: { id: string; name: string; event: string | null; count: number }[]
    asides: { id: string; name: string; count: number }[]
    sales: number
  }
  leads: {
    total: number
    before: number
    now: number[]
    prev: number[]
    sources: { meta: number; direct: number; added: number }
  }
  needs: Partial<Record<Need, { count: number; names: string[] }>>
  replies: { bot: number[]; you: number[]; botMinutes: number | null; youMinutes: number | null }
  events: { name: string; sent: number; skipped: number; failed: number }[]
  plan: { late: number; days: { date: string; auto: number; you: number }[] }
  setup: BoardSetup
}

export function parseRange(raw: string | null | undefined): BoardRange {
  return BOARD_RANGES.find((r) => String(r) === raw) ?? DEFAULT_RANGE
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export async function loadBoard(db: SupabaseClient, days: BoardRange, timeZone: string): Promise<Board> {
  const args = { p_days: days, p_tz: timeZone }
  const [board, sources, scores] = await Promise.all([
    db.rpc('dashboard_board', args),
    db.rpc('lead_source_results', args),
    db.rpc('lead_score_results', args),
  ])
  const error = board.error ?? sources.error ?? scores.error
  if (error) throw error
  return { ...board.data, sourceResults: sources.data, scoreResults: scores.data } as Board
}

export type Health = 'good' | 'bad' | 'off'

/** `phone` is what Meta itself says about the number; undefined while asking. */
export function boardHealth(
  status: BoardStatus,
  phone: 'connected' | 'disconnected' | 'unavailable' | undefined,
): Record<keyof BoardStatus, Health> {
  const connected = status.whatsapp.connected && phone !== 'disconnected' && phone !== 'unavailable'
  const { bot, meta, followUps } = status
  return {
    whatsapp: connected ? 'good' : 'bad',
    bot: !bot.on ? 'off' : bot.failed > 0 ? 'bad' : 'good',
    meta: !meta.on ? 'off' : meta.failed > 0 ? 'bad' : 'good',
    followUps: !followUps.on ? 'off' : followUps.problem || !connected ? 'bad' : 'good',
  }
}

export function percent(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 100) : 0
}

export const total = (values: number[]) => values.reduce((a, b) => a + b, 0)

export interface DurationParts {
  unit: 'seconds' | 'minutes' | 'hours' | 'days'
  value: number
  remainder: number
}

export function splitDuration(minutes: number): DurationParts {
  if (minutes < 1) return { unit: 'seconds', value: Math.round(minutes * 60), remainder: 0 }
  if (minutes < 60) {
    const value = minutes < 10 ? Math.round(minutes * 10) / 10 : Math.round(minutes)
    return { unit: 'minutes', value, remainder: 0 }
  }
  if (minutes < 1440) {
    const total = Math.round(minutes)
    return { unit: 'hours', value: Math.floor(total / 60), remainder: total % 60 }
  }
  const hours = Math.round(minutes / 60)
  return { unit: 'days', value: Math.floor(hours / 24), remainder: hours % 24 }
}

/** "2026-12-24T09:00" or "2026-12-24", read as local time. */
export function localDate(t: string): Date {
  const [date, time = '00:00'] = t.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return new Date(y, m - 1, d, hh, mm)
}

export interface SetupStep {
  id: 'whatsapp' | 'contacts' | 'template' | 'teammate'
  done: boolean
  href: string
}

export function setupSteps(setup: BoardSetup): SetupStep[] {
  return [
    { id: 'whatsapp', done: setup.whatsappConnected, href: '/settings?tab=whatsapp' },
    { id: 'contacts', done: setup.hasContacts, href: '/contacts' },
    { id: 'template', done: setup.hasApprovedTemplate, href: '/settings?tab=templates' },
    { id: 'teammate', done: setup.memberCount > 1, href: '/settings?tab=members' },
  ]
}
