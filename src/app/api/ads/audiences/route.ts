import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { logTeam } from '@/lib/account/log-team'
import { stateOf } from '@/lib/ads/access'
import {
  AUDIENCE_COLUMNS, SIMILAR_FROM, audiencePhones, createAudience, createSimilar, deleteAudience, sendAudience, type Audience,
} from '@/lib/ads/audiences'
import { connectAds, type Connection } from '@/lib/ads/connection'
import type { SpendState } from '@/lib/ads/report'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

export const maxDuration = 120

export interface AudiencesNow {
  state: SpendState | 'choose'
  adAccount: string | null
  audiences: Audience[]
  /** Every lead stage, with the people who may be sent. */
  stages: { id: string; name: string; people: number }[]
}

function refused(err: unknown) {
  console.error('[ads/audiences]', err instanceof Error ? err.message : err)
  const own = err instanceof MetaApiError
  // 1870090: the terms for lists of customers are not accepted in Meta yet.
  const terms = own && (err.subcode === 1870090 || err.code === 1870090)
  return NextResponse.json({ error: terms ? 'terms' : 'meta', message: own ? (err.details ?? err.message) : null }, { status: 502 })
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'audiences')
    let ads: Connection | null = null
    let state: AudiencesNow['state']
    try {
      ads = await connectAds(supabaseAdmin(), accountId)
      state = ads.state
    } catch (err) {
      state = stateOf(err)
    }
    const account = ads?.state === 'ok' ? ads.account : null
    if (!account) return NextResponse.json({ state, adAccount: null, audiences: [], stages: [] } satisfies AudiencesNow)
    const [audiences, stages] = await Promise.all([
      supabase.from('ad_audiences').select(AUDIENCE_COLUMNS).eq('account_id', accountId).eq('ad_account_id', account.id).order('created_at'),
      supabase.from('lead_stages').select('id, name').eq('account_id', accountId).order('position'),
    ])
    const error = audiences.error ?? stages.error
    if (error) throw new Error(error.message)
    const people = await Promise.all((stages.data ?? []).map((s) => audiencePhones(supabaseAdmin(), accountId, [s.id])))
    return NextResponse.json({
      state,
      adAccount: account.id,
      audiences: audiences.data as Audience[],
      stages: (stages.data ?? []).map((s, i) => ({ ...s, people: people[i].length })),
    } satisfies AudiencesNow)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** A new list from lead stages, or, with `similar`, people like those of a list. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'audiences')
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => ({}))) as { name?: unknown; stage_ids?: unknown; similar?: unknown }
    const bad = () => NextResponse.json({ error: 'bad_request' }, { status: 400 })

    let ads
    try {
      ads = await connectAds(supabaseAdmin(), accountId)
    } catch (err) {
      return refused(err)
    }
    if (ads.state !== 'ok') return NextResponse.json({ error: ads.state }, { status: 409 })
    const { account, token } = ads

    if (typeof body.similar === 'string') {
      const { data: from } = await supabase.from('ad_audiences').select(AUDIENCE_COLUMNS)
        .eq('id', body.similar).eq('account_id', accountId).eq('ad_account_id', account.id).maybeSingle<Audience>()
      if (!from) return NextResponse.json({ error: 'not_found' }, { status: 404 })
      if (from.similar_id || from.people < SIMILAR_FROM) return bad()
      let similar_id
      try {
        similar_id = await createSimilar(account, token, from)
      } catch (err) {
        return refused(err)
      }
      const { data, error } = await db.from('ad_audiences').update({ similar_id }).eq('id', from.id).select(AUDIENCE_COLUMNS).single()
      if (error) throw new Error(error.message)
      await logTeam(accountId, userId, 'Data', 'audience_similar', { name: from.name })
      return NextResponse.json({ audience: data as Audience })
    }

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const stageIds = Array.isArray(body.stage_ids) ? [...new Set(body.stage_ids.map(String))] : []
    if (!name || name.length > 60 || !stageIds.length) return bad()
    const { data: known } = await supabase.from('lead_stages').select('id').eq('account_id', accountId).in('id', stageIds)
    if (known?.length !== stageIds.length) return bad()

    let meta_id
    try {
      meta_id = await createAudience(account, token, name)
    } catch (err) {
      return refused(err)
    }
    const { data: row, error } = await db.from('ad_audiences')
      .insert({ account_id: accountId, ad_account_id: account.id, meta_id, name, stage_ids: stageIds })
      .select(AUDIENCE_COLUMNS).single<Audience>()
    if (error) {
      await deleteAudience(token, meta_id).catch(() => {})
      throw new Error(error.message)
    }
    await logTeam(accountId, userId, 'Data', 'audience_made', { name })
    return NextResponse.json({ audience: await sendAudience(db, accountId, token, row) }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Takes the list out of Meta. Similar people already found stay there. */
export async function DELETE(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'audiences')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    const { data: row } = await supabase.from('ad_audiences').select('id, meta_id, name, ad_account_id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    try {
      const ads = await connectAds(supabaseAdmin(), accountId)
      if (ads.state !== 'ok' || ads.account.id !== row.ad_account_id) return NextResponse.json({ error: 'not_connected' }, { status: 409 })
      await deleteAudience(ads.token, row.meta_id)
    } catch (err) {
      return refused(err)
    }
    const { error } = await supabaseAdmin().from('ad_audiences').delete().eq('id', row.id)
    if (error) throw new Error(error.message)
    await logTeam(accountId, userId, 'Data', 'audience_gone', { name: row.name })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
