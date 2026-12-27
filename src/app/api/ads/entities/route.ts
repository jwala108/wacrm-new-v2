import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { stateOf } from '@/lib/ads/access'
import { adSettings, connectAds, type Connection } from '@/lib/ads/connection'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { changeEntity, dailyTotal, getEntity, LEVELS, listAll, overLimit, type AdAccount, type AdEntity, type AdSettings, type Change, type Level } from '@/lib/ads/control'
import { getMetaSpendPerAd } from '@/lib/ads/meta-ads'
import type { SpendState } from '@/lib/ads/report'
import { logTeam } from '@/lib/account/log-team'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

export interface AdsNow {
  state: SpendState | 'choose'
  settings: AdSettings
  account: AdAccount | null
  choices: AdAccount[]
  entities: AdEntity[]
  /** By `campaign:ID`, `adset:ID` and `ad:ID`. Null for members who see only their own leads. */
  spend: Record<string, number> | null
  dailyTotal: number
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Every campaign, ad set and ad as Meta has it now, and what each cost in the period. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    await requireFeature({ supabase, accountId }, 'ads')
    const limit = await checkRateLimit(`ad-report:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)
    const params = new URL(request.url).searchParams
    const since = params.get('from') ?? ''
    const until = params.get('to') ?? ''
    if (!DAY.test(since) || !DAY.test(until)) return NextResponse.json({ error: 'from and to must be dates' }, { status: 400 })

    let found: Connection | null = null
    const reply = (state: AdsNow['state'], more: Partial<AdsNow> = {}) =>
      NextResponse.json({
        state,
        settings: found!.settings,
        account: found?.state === 'ok' ? found.account : null,
        choices: found && found.state !== 'ok' ? found.choices : [],
        entities: [],
        spend: null,
        dailyTotal: 0,
        ...more,
      } satisfies AdsNow)
    try {
      found = await connectAds(supabaseAdmin(), accountId)
      if (found.state !== 'ok') return reply(found.state)
      const { data: onlyOwn } = await supabase.rpc('sees_only_own_leads')
      const [entities, spent] = await Promise.all([
        listAll(found.account, found.token),
        onlyOwn === false ? getMetaSpendPerAd(found.account.id, { since, until }, found.token) : null,
      ])
      const spend: Record<string, number> = {}
      for (const s of spent ?? []) {
        for (const key of [`ad:${s.adId}`, `adset:${s.adsetId}`, `campaign:${s.campaignId}`]) spend[key] = (spend[key] ?? 0) + s.spend
      }
      return reply('ok', {
        entities: spent ? entities : entities.map((e) => ({ ...e, budget: null, lifetime: null })),
        spend: spent && spend,
        dailyTotal: spent ? dailyTotal(entities) : 0,
      })
    } catch (err) {
      console.error('[ads/entities] Meta lookup failed:', err instanceof Error ? err.message : err)
      found ??= { state: 'choose', choices: [], settings: await adSettings(supabase, accountId) }
      return reply(stateOf(err))
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

function readChange(body: Record<string, unknown>): Change | null {
  if (typeof body.on === 'boolean') return { on: body.on }
  return typeof body.budget === 'number' && body.budget > 0 && Number.isFinite(body.budget) ? { budget: body.budget } : null
}

/**
 * Switch one on or off, or give it another daily budget. What Meta says now
 * is read first: when it is not what the person had on the screen, nothing
 * is changed.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ads')
    const limit = await checkRateLimit(`ad-change:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const change = readChange(body)
    const level = body.level as Level
    const id = body.id
    if (!change || !LEVELS.includes(level) || typeof id !== 'string' || !/^\d+$/.test(id)) {
      return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    }
    try {
      const ads = await connectAds(supabaseAdmin(), accountId)
      if (ads.state !== 'ok') return NextResponse.json({ error: ads.state }, { status: 409 })
      const { account, token, settings } = ads
      if (!settings.can_change) return NextResponse.json({ error: 'off' }, { status: 403 })

      const [now, entities] = await Promise.all([getEntity(account, token, level, id), listAll(account, token)])
      if (!now) return NextResponse.json({ error: 'not_found' }, { status: 404 })
      const seen = 'on' in change ? now.on === body.seen : now.budget === body.seen
      if (!seen) return NextResponse.json({ error: 'changed', entity: now }, { status: 409 })
      if ('budget' in change && now.budget === null) return NextResponse.json({ error: 'bad_request' }, { status: 400 })
      const total = overLimit(entities, id, change, settings.daily_limit)
      if (total !== null) return NextResponse.json({ error: 'limit', total, limit: settings.daily_limit }, { status: 422 })

      await changeEntity(account, token, id, change)
      const money = (value: number) => `${account.currency} ${value}`
      await logTeam(accountId, userId, 'Data', 'on' in change ? (change.on ? 'ad_on' : 'ad_off') : 'ad_budget', {
        name: now.name,
        ...('budget' in change ? { from: money(now.budget!), to: money(change.budget) } : {}),
      })
      return NextResponse.json({ entity: await getEntity(account, token, level, id) })
    } catch (err) {
      console.error('[ads/entities] change failed:', err instanceof Error ? err.message : err)
      return NextResponse.json(
        { error: 'meta', state: stateOf(err), message: err instanceof MetaApiError ? (err.details ?? err.message) : null },
        { status: 502 },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
