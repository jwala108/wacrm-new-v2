import { throwMetaError } from '@/lib/whatsapp/meta-api'
import { metaApiBase } from '@/lib/whatsapp/meta-version'

export const LEVELS = ['campaign', 'adset', 'ad'] as const
export type Level = (typeof LEVELS)[number]

/** `parentOff`: on by itself, but its campaign or ad set is off. */
export type EntityState = 'running' | 'off' | 'parentOff' | 'review' | 'rejected' | 'problem'

export interface AdEntity {
  id: string
  level: Level
  name: string
  on: boolean
  state: EntityState
  /** A day, in the money of the ad account. Null when it has none of its own. */
  budget: number | null
  /** For its whole life; Meta spreads it, so it is not changed here. */
  lifetime: number | null
  campaignId: string
  adsetId: string | null
  /** Meta's words on a rejected ad or a problem. */
  why: string | null
}

export interface AdAccount {
  id: string
  name: string
  currency: string
  /** False when Meta stopped the account, for example over an unpaid bill. */
  active: boolean
}

export interface AdSettings {
  ad_account_id: string | null
  can_change: boolean
  daily_limit: number
}

export const DEFAULT_SETTINGS: AdSettings = { ad_account_id: null, can_change: false, daily_limit: 2000 }

interface MetaEntity {
  id: string
  name: string
  account_id: string
  status: string
  effective_status: string
  daily_budget?: string
  lifetime_budget?: string
  campaign_id?: string
  adset_id?: string
  issues_info?: { error_summary?: string; error_message?: string }[]
  ad_review_feedback?: { global?: Record<string, string> }
}

const COMMON = 'id,name,account_id,status,effective_status,issues_info'
const FIELDS: Record<Level, string> = {
  campaign: `${COMMON},daily_budget,lifetime_budget`,
  adset: `${COMMON},daily_budget,lifetime_budget,campaign_id`,
  ad: `${COMMON},campaign_id,adset_id,ad_review_feedback`,
}
const EDGE: Record<Level, string> = { campaign: 'campaigns', adset: 'adsets', ad: 'ads' }

/** Meta counts money in the smallest coin, except where a currency has none. */
const NO_COINS = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND'])
const coins = (currency: string) => (NO_COINS.has(currency) ? 1 : 100)

/** Never from a cache: what is on the screen must be what Meta says now. */
export async function meta<T>(path: string, token: string, params: Record<string, string>, method: 'GET' | 'POST' | 'DELETE' = 'GET'): Promise<T> {
  const query = new URLSearchParams(params)
  const res = await fetch(`${metaApiBase()}/${path}${method === 'POST' ? '' : `?${query}`}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(method === 'POST' ? { body: query } : {}),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  return (await res.json()) as T
}

async function all<T>(path: string, token: string, params: Record<string, string>): Promise<T[]> {
  const rows: T[] = []
  let after: string | undefined
  do {
    const page: { data: T[]; paging?: { next?: string; cursors?: { after?: string } } } = await meta(path, token, {
      ...params, limit: '200', ...(after ? { after } : {}),
    })
    rows.push(...page.data)
    after = page.paging?.next ? page.paging.cursors?.after : undefined
  } while (after)
  return rows
}

function stateOf(m: MetaEntity): EntityState {
  switch (m.effective_status) {
    case 'ACTIVE':
    case 'PREAPPROVED':
      return 'running'
    case 'PAUSED':
      return 'off'
    case 'CAMPAIGN_PAUSED':
    case 'ADSET_PAUSED':
      return 'parentOff'
    case 'PENDING_REVIEW':
    case 'IN_PROCESS':
      return 'review'
    case 'DISAPPROVED':
      return 'rejected'
    default:
      return 'problem'
  }
}

export function toEntity(m: MetaEntity, level: Level, currency: string): AdEntity {
  const money = (value: string | undefined) => (Number(value) > 0 ? Number(value) / coins(currency) : null)
  const reasons = Object.entries(m.ad_review_feedback?.global ?? {}).map(([title, text]) => `${title}: ${text}`)
  const issues = (m.issues_info ?? []).map((i) => i.error_summary ?? i.error_message ?? '')
  return {
    id: m.id,
    level,
    name: m.name,
    on: m.status === 'ACTIVE',
    state: stateOf(m),
    budget: money(m.daily_budget),
    lifetime: money(m.lifetime_budget),
    campaignId: m.campaign_id ?? m.id,
    adsetId: level === 'adset' ? m.id : (m.adset_id ?? null),
    why: [...reasons, ...issues].filter(Boolean).join('\n') || null,
  }
}

interface MetaAccount { account_id: string; name: string; currency: string; account_status: number }
const toAccount = (a: MetaAccount): AdAccount => ({
  id: a.account_id,
  name: a.name,
  currency: a.currency,
  // 9: Meta gives a few days to pay, and the ads still run.
  active: a.account_status === 1 || a.account_status === 9,
})
const ACCOUNT = 'account_id,name,currency,account_status'

export const listAdAccounts = async (token: string) =>
  (await all<MetaAccount>('me/adaccounts', token, { fields: ACCOUNT })).map(toAccount)

export const getAdAccount = async (id: string, token: string) =>
  toAccount(await meta<MetaAccount>(`act_${id}`, token, { fields: ACCOUNT }))

export async function listEntities(account: AdAccount, token: string, level: Level): Promise<AdEntity[]> {
  const rows = await all<MetaEntity>(`act_${account.id}/${EDGE[level]}`, token, { fields: FIELDS[level] })
  return rows
    .filter((m) => m.effective_status !== 'ARCHIVED' && m.effective_status !== 'DELETED')
    .map((m) => toEntity(m, level, account.currency))
}

export async function listAll(account: AdAccount, token: string): Promise<AdEntity[]> {
  return (await Promise.all(LEVELS.map((level) => listEntities(account, token, level)))).flat()
}

/** Null when it is not in this ad account: an id from outside must not be changed. */
export async function getEntity(account: AdAccount, token: string, level: Level, id: string): Promise<AdEntity | null> {
  const m = await meta<MetaEntity>(id, token, { fields: FIELDS[level] })
  return m.account_id === account.id ? toEntity(m, level, account.currency) : null
}

export type Change = { on: boolean } | { budget: number }

export async function changeEntity(account: AdAccount, token: string, id: string, change: Change): Promise<void> {
  await meta(id, token, 'on' in change
    ? { status: change.on ? 'ACTIVE' : 'PAUSED' }
    : { daily_budget: String(Math.round(change.budget * coins(account.currency))) }, 'POST')
}

/**
 * The most all ads together may spend on a day. Budgets for a whole life
 * are not in it: Meta spreads them as it likes.
 */
export function dailyTotal(entities: AdEntity[]): number {
  const adsets = entities.filter((e) => e.level === 'adset' && e.on)
  return entities
    .filter((e) => e.level === 'campaign' && e.on)
    .reduce((sum, c) => sum + (c.budget ?? adsets.filter((s) => s.campaignId === c.id).reduce((n, s) => n + (s.budget ?? 0), 0)), 0)
}

/** The new daily total when the change goes over the limit, else null. Spending less is always fine. */
export function overLimit(entities: AdEntity[], id: string, change: Change, limit: number): number | null {
  const after = dailyTotal(entities.map((e) => (e.id === id ? { ...e, ...change } : e)))
  return after > limit && after > dailyTotal(entities) ? after : null
}

/** What switching this on may cost a day by itself. Null when Meta spreads one sum over its whole life. */
export function costPerDay(entity: AdEntity, entities: AdEntity[]): number | null {
  if (entity.budget) return entity.budget
  if (entity.level === 'campaign') {
    return entities
      .filter((e) => e.level === 'adset' && e.on && e.campaignId === entity.id)
      .reduce((n, e) => n + (e.budget ?? 0), 0) || null
  }
  const above = entities.find((e) => e.id === (entity.level === 'ad' ? entity.adsetId : entity.campaignId))
  return above ? (above.level === 'adset' ? costPerDay(above, entities) : above.budget) : null
}
