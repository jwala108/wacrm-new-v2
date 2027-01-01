import type { SupabaseClient } from '@supabase/supabase-js'

import { judgeCost, reportRows, type AdReport } from '@/lib/ads/report'
import { countNeeds } from '@/lib/tasks/needs'
import type { PhoneHealth } from '@/lib/whatsapp/phone-health'
import { boardHealth, percent, total, type Board, type Health } from './board'
import type { Days } from './period'

export interface HotLead {
  chatId: string
  name: string | null
  since: string
  score: number
}

/** From `dashboard_today()` (migration 097). */
export interface Today {
  /** Chats that have waited over an hour, and the one that waited longest. */
  waiting: { count: number; name: string | null; since: string | null }
  hot: { count: number; leads: HotLead[] }
  /** The period before, up to the same hour. */
  before: { leads: number; second: number }
  goal: { goal: number | null; sold: number }
  works: {
    broadcasts: { status: 'scheduled' | 'sending' | 'sent' | 'failed'; at: string; sent: number; failed: number } | null
    templates: { approved: number; stopped: number }
    score: { on: boolean; lastAt: string | null; behind: number }
    phones: number
  }
  /** Leads that Drip, a date message or the AI agent could not finish. */
  needs: number
  /** My own tasks that are late, and when the oldest was due. */
  overdue: { count: number; since: string | null }
  colors: Record<string, string>
  /** The Facebook Pages in use, and why one does not work. */
  pages: { name: string; problem: string | null }[]
}

export async function loadToday(db: SupabaseClient, { from, to }: Days, timeZone: string): Promise<Today> {
  const { data: session } = await db.auth.getSession()
  const [{ data, error }, pages, needs, tasks] = await Promise.all([
    db.rpc('dashboard_today', { p_from: from, p_to: to, p_tz: timeZone }),
    db.from('meta_pages').select('name, leads_problem, messages_problem, instant_problem, comments_problem')
      .or('leads_on.eq.true,messages_on.eq.true,instagram_on.eq.true,comments_on.eq.true'),
    countNeeds(db),
    db.from('tasks').select('due_at', { count: 'exact' }).eq('assigned_to', session.session!.user.id)
      .is('completed_at', null).lt('due_at', new Date().toISOString()).order('due_at').limit(1),
  ])
  const failed = error ?? pages.error ?? tasks.error
  if (failed) throw failed
  return {
    ...data,
    needs,
    overdue: { count: tasks.count ?? 0, since: tasks.data![0]?.due_at ?? null },
    pages: pages.data!.map((p) => ({ name: p.name, problem: p.leads_problem ?? p.messages_problem ?? p.instant_problem ?? p.comments_problem })),
  } as Today
}

export const FEATURES = ['bot', 'meta', 'followUps', 'broadcasts', 'adReport', 'templates', 'score', 'pages', 'phones'] as const
export type Feature = (typeof FEATURES)[number]

/** Every feature and the number itself. `report` is null while Meta is asked. */
export function featureHealth(
  board: Board,
  today: Today,
  phone: PhoneHealth['state'] | undefined,
  report: AdReport | null,
): Record<Feature | 'whatsapp', Health> {
  const { broadcasts, templates, score, phones } = today.works
  const adReport =
    // Without a cost from Meta nothing is known, so no tick.
    !report || report.spend === 'hidden' || (report.spend === 'ok' && report.ads.every((a) => a.spend === null))
      ? 'off'
      : ['ok', 'partial', 'mixed'].includes(report.spend)
        ? 'good'
        : 'bad'
  const health = boardHealth(board.status, phone)
  // A number that was never there has not stopped working.
  if (!board.status.whatsapp.connected && !board.setup.hasConversations) health.whatsapp = 'off'
  return {
    ...health,
    broadcasts: !broadcasts ? 'off' : broadcasts.status === 'failed' || broadcasts.failed > broadcasts.sent ? 'bad' : 'good',
    adReport,
    templates: templates.approved ? 'good' : templates.stopped ? 'bad' : 'off',
    score: !score.on ? 'off' : score.behind ? 'bad' : 'good',
    pages: !today.pages.length ? 'off' : today.pages.some((p) => p.problem) ? 'bad' : 'good',
    phones: phones ? 'good' : 'off',
  }
}

/** Fewer leads than this say nothing about a week. */
const ENOUGH_LEADS = 20
/** An ad with fewer leads in the stage is not called good yet. */
const ENOUGH_GOOD = 5

export type TodayItem = { id: string; tone: 'red' | 'amber' | 'green' } & (
  | { kind: 'stop'; feature: Feature | 'whatsapp' }
  | { kind: 'late' | 'hot' | 'needs' | 'overdue' }
  | { kind: 'cost' | 'well'; ad: string; stage: string; spend: number; count: number; target: number }
  | { kind: 'few'; stage: string; now: number; of: number; before: number; ofBefore: number }
)

/** What to do, the most urgent first. Fixed rules, and silent on too little data. */
export function todayItems(
  board: Board,
  today: Today,
  health: Record<Feature | 'whatsapp', Health>,
  report: AdReport | null,
): TodayItem[] {
  const items: TodayItem[] = []
  for (const feature of ['whatsapp', ...FEATURES] as const) {
    // With the number down, follow-ups stand still for the same reason.
    if (health[feature] !== 'bad' || (feature === 'followUps' && health.whatsapp === 'bad')) continue
    items.push({ id: `stop:${feature}`, tone: 'red', kind: 'stop', feature })
  }
  if (today.waiting.count) items.push({ id: 'late', tone: 'red', kind: 'late' })
  if (today.hot.count) items.push({ id: 'hot', tone: 'red', kind: 'hot' })

  if (today.needs) items.push({ id: 'needs', tone: 'amber', kind: 'needs' })
  if (today.overdue.count) items.push({ id: 'overdue', tone: 'amber', kind: 'overdue' })

  const [first, second] = board.funnel.stages
  const { leads, second: secondBefore } = today.before
  if (first && second && first.count >= ENOUGH_LEADS && leads >= ENOUGH_LEADS) {
    const now = second.count / first.count
    if (now < (secondBefore / leads) * 0.75) {
      items.push({ id: 'few', tone: 'amber', kind: 'few', stage: second.name, now: second.count, of: first.count, before: secondBefore, ofBefore: leads })
    }
  }

  if (report?.spend === 'ok') {
    const judged = reportRows(report.ads, 'ads').flatMap((ad) =>
      report.stages.flatMap((stage, i) =>
        ad.spend && stage.target
          ? [{ key: ad.key, name: ad.name ?? '', stage: stage.name, target: stage.target, spend: ad.spend, count: ad.paidFor[i] }]
          : [],
      ),
    )
    const times = (j: (typeof judged)[number]) => j.spend / Math.max(j.count, 1) / j.target
    const dear = judged.filter((j) => judgeCost(j.spend, j.count, j.target) === 'over').sort((a, b) => times(b) - times(a))[0]
    const cheap = judged.filter((j) => j.count >= ENOUGH_GOOD && times(j) <= 0.6).sort((a, b) => times(a) - times(b))[0]
    for (const [kind, tone, j] of [['cost', 'amber', dear], ['well', 'green', cheap]] as const) {
      if (j) items.push({ id: `${kind}:${j.key}`, tone, kind, ad: j.name, stage: j.stage, spend: j.spend, count: j.count, target: j.target })
    }
  }
  return items
}

/** How much of the answering the bot does; null when nobody answered. */
export function botShare(replies: Board['replies']): number | null {
  const bot = total(replies.bot)
  const all = bot + total(replies.you)
  return all ? percent(bot, all) : null
}

const LATER_KEY = 'dashboard-later'

/** Items put off until tomorrow, on this device: id and the day it was put off. */
export function readLater(today: string, person: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(`${LATER_KEY}.${person}`) ?? '{}') as Record<string, string>
    return Object.keys(saved).filter((id) => saved[id] === today)
  } catch {
    return []
  }
}

export function writeLater(ids: string[], today: string, person: string) {
  try {
    localStorage.setItem(`${LATER_KEY}.${person}`, JSON.stringify(Object.fromEntries(ids.map((id) => [id, today]))))
  } catch {
    // Private mode: it comes back with the next visit.
  }
}
