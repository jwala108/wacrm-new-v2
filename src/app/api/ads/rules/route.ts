import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { stateOf } from '@/lib/ads/access'
import { adSettings, connectAds } from '@/lib/ads/connection'
import { adWeek, catches, RULE_COLUMNS, type AdRule } from '@/lib/ads/rules'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export interface RulesNow {
  /** With the names of the ads it would have caught in the last 7 days; null when Meta does not answer. */
  rules: (AdRule & { would: string[] | null })[]
  /** The stages a lead passes on the way to a sale. */
  stages: { id: string; name: string }[]
  currency: string | null
  /** May the CRM change ads at all? */
  canChange: boolean
}

const MAX_RULES = 20
const bad = () => NextResponse.json({ error: 'bad_request' }, { status: 400 })

/** The rules, each tried on the last 7 days. */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ad_rules')
    const limit = await checkRateLimit(`ad-report:${userId}`, RATE_LIMITS.adReport)
    if (!limit.success) return rateLimitResponse(limit)
    const [rules, steps, settings] = await Promise.all([
      supabase.from('ad_rules').select(RULE_COLUMNS).eq('account_id', accountId).order('created_at').order('is_on', { ascending: false }),
      supabaseAdmin().rpc('lead_steps', { p_account_id: accountId }),
      adSettings(supabase, accountId),
    ])
    const error = rules.error ?? steps.error
    if (error) throw new Error(error.message)

    let week = null
    let currency = null
    try {
      const ads = await connectAds(supabaseAdmin(), accountId)
      if (ads.state === 'ok') {
        currency = ads.account.currency
        week = await adWeek(supabaseAdmin(), accountId, ads.account, ads.token)
      }
    } catch (err) {
      console.error('[ads/rules] Meta lookup failed:', stateOf(err), err instanceof Error ? err.message : err)
    }
    return NextResponse.json({
      rules: (rules.data as AdRule[]).map((rule) => ({ ...rule, would: week && week.filter((ad) => catches(rule, ad)).map((ad) => ad.name) })),
      stages: (steps.data as { id: string; name: string; step: number | null }[])
        .filter((s) => s.step !== null).sort((a, b) => a.step! - b.step!).map(({ id, name }) => ({ id, name })),
      currency,
      canChange: settings.can_change,
    } satisfies RulesNow)
  } catch (err) {
    return toErrorResponse(err)
  }
}

async function ownStage(db: SupabaseClient, accountId: string, id: unknown): Promise<boolean> {
  const { data } = await db.from('lead_stages').select('id').eq('id', String(id)).eq('account_id', accountId).maybeSingle()
  return data !== null
}

const amount = (value: unknown) => typeof value === 'number' && value > 0 && value < 1e9

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ad_rules')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const stage = body.stage_id ?? null
    if (!amount(body.spent) || (stage !== null && !amount(body.cost)) || !(body.action === 'tell' || body.action === 'off')) return bad()
    if (stage !== null && !(await ownStage(supabase, accountId, stage))) return bad()
    const { count } = await supabase.from('ad_rules').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_RULES) return NextResponse.json({ error: 'too_many' }, { status: 409 })
    const { error } = await supabaseAdmin().from('ad_rules').insert({
      account_id: accountId, stage_id: stage, cost: stage === null ? null : body.cost, spent: body.spent, action: body.action,
    })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ad_rules')
    const { id, is_on, ...body } = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const next: Record<string, unknown> = {}
    if (typeof is_on === 'boolean') next.is_on = is_on
    if (body.action === 'tell' || body.action === 'off') next.action = body.action
    if (amount(body.cost)) next.cost = body.cost
    if (amount(body.spent)) next.spent = body.spent
    if (body.stage_id !== undefined) {
      if (!(await ownStage(supabase, accountId, body.stage_id))) return bad()
      next.stage_id = body.stage_id
    }
    if (typeof id !== 'string' || !Object.keys(next).length) return bad()
    // Another amount or a fresh start: what it catches from now on is news.
    if (!('action' in next) || Object.keys(next).length > 1) next.caught = []
    let update = supabaseAdmin().from('ad_rules').update(next).eq('id', id).eq('account_id', accountId)
    // A rule without a stage has no price for one lead of it.
    if ('cost' in next || 'stage_id' in next) update = update.not('stage_id', 'is', null)
    const { data, error } = await update.select('id')
    if (error) throw new Error(error.message)
    return data.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'not_found' }, { status: 404 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ad_rules')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    const { error } = await supabaseAdmin().from('ad_rules').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
