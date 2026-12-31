// The platform's AI models, their rates, and what agencies owe (platform admin
// only): the one place that says who makes a model.
// GET → PlatformAi
// POST { id? , provider?, base_url?, api_key? } → { models }: what a key can use
// PUT { key } | { model } | { settings } | { agency } | { bill, paid }
// DELETE { key } | { model }
import { NextResponse } from 'next/server'

import { authorizePlatform } from '@/lib/admin/clients'
import { loadKeysAndModels, modelsOfKey, removeKeyOrModel, saveKey, saveModel, type KeysAndModels } from '@/lib/ai/model-admin'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { loadBills, markPaid, usedSoFar, type Bill } from '@/lib/billing/bills'
import { monthStart } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
export const maxDuration = 60

export interface PlatformAi extends KeysAndModels {
  settings: { own_keys: boolean; stop_after_days: number | null }
  agencies: {
    id: string; name: string; isOurs: boolean; own_key: boolean; uses_own: boolean; clients: number
    /** AI chatbot and Exam on the platform's key, this month. `unknown`: calls whose cost nobody told. */
    cost: number; charge: number
    /** This month's calling, for the next bill. */
    calling: number
  }[]
  /** What agencies owe the platform. */
  bills: Bill[]
}

type Body = Record<string, unknown>
const readBody = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Body
const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null

export async function GET() {
  try {
    const auth = await authorizePlatform(true)
    if (auth instanceof Response) return auth
    const { db } = auth
    const [own, settings, agencies, admins, totals] = await Promise.all([
      loadKeysAndModels(db, null),
      db.from('ai_platform').select('own_keys, stop_after_days').single(),
      db.from('agencies').select('id, name, ai_own_key, ai_uses_own, owner:agency_members(user_id), clients:accounts(id)').eq('agency_members.role', 'owner').order('created_at'),
      db.from('platform_admins').select('user_id'),
      db.rpc('ai_key_totals', { p_from: monthStart() }),
    ])
    const failed = settings.error ?? agencies.error ?? admins.error ?? totals.error
    if (failed) throw failed
    const ours = new Set(admins.data!.map((x) => x.user_id))
    const rows = agencies.data as unknown as { id: string; name: string; ai_own_key: boolean; ai_uses_own: boolean; owner: { user_id: string }[]; clients: { id: string }[] }[]
    const [used, bills] = await Promise.all([usedSoFar(db, rows.flatMap((a) => a.clients.map((c) => c.id))), loadBills(db, { agencies: rows.map((a) => a.id) })])
    return NextResponse.json({
      ...own,
      settings: settings.data!,
      agencies: rows.map((a) => {
        const isOurs = a.owner.some((o) => ours.has(o.user_id))
        const sum = (totals.data as { agency_id: string | null; cost: number; charge: number }[]).find((x) => x.agency_id === a.id)
        const calls = used.filter((x) => x.part === 'calling' && a.clients.some((c) => c.id === x.account_id))
        return {
          id: a.id, name: a.name, isOurs, own_key: a.ai_own_key, uses_own: a.ai_uses_own, clients: a.clients.length,
          cost: sum?.cost ?? 0, charge: sum?.charge ?? 0, calling: calls.reduce((n, x) => n + (isOurs ? x.cost : x.agency_cost), 0),
        }
      }),
      bills,
    } satisfies PlatformAi)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const models = await modelsOfKey(auth.db, null, await readBody(request))
    return Array.isArray(models) ? NextResponse.json({ models }) : NextResponse.json({ error: models!.error }, { status: models!.status })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const { db, userId } = auth
    const body = await readBody(request)
    const bad = (error = t('common.invalidRequestBody'), status = 400) => NextResponse.json({ error }, { status })
    const done = NextResponse.json({ ok: true })

    if (isObject(body.key) || isObject(body.model)) {
      const refused = isObject(body.key) ? await saveKey(db, null, body.key) : await saveModel(db, null, body.model as Body)
      return refused ? bad(refused.error, refused.status) : done
    }
    if (isObject(body.settings)) {
      const { own_keys, stop_after_days: days } = body.settings
      if (typeof own_keys !== 'boolean' || !(days === null || (Number.isInteger(days) && (days as number) >= 1 && (days as number) <= 90))) return bad()
      const { error } = await db.from('ai_platform').update({ own_keys, stop_after_days: days }).eq('id', true)
      if (error) throw error
      if (!own_keys) await backToPlatform(db)
      return done
    }
    if (isObject(body.agency)) {
      if (!isUuid(body.agency.id) || typeof body.agency.own_key !== 'boolean') return bad()
      const { error } = await db.from('agencies').update({ ai_own_key: body.agency.own_key }).eq('id', body.agency.id)
      if (error) throw error
      if (!body.agency.own_key) await backToPlatform(db, body.agency.id)
      return done
    }
    if (isUuid(body.bill) && typeof body.paid === 'boolean') {
      // Only what agencies owe: a client's bill belongs to its agency.
      const { data, error } = await db.from('ai_bills').select('id').eq('id', body.bill).not('agency_id', 'is', null).maybeSingle()
      if (error) throw error
      return data && (await markPaid(db, body.bill, body.paid, userId)) ? done : bad(t('billing.notPayable'), 409)
    }
    return bad()
  } catch (err) {
    return toErrorResponse(err)
  }
}

type Db = Parameters<typeof loadKeysAndModels>[0]
/** Its own key is not allowed any more: its clients answer with the platform's models from now on. */
async function backToPlatform(db: Db, agencyId?: string) {
  let query = db.from('agencies').select('id').eq('ai_uses_own', true)
  if (agencyId) query = query.eq('id', agencyId)
  const { data, error } = await query
  if (error) throw error
  for (const { id } of data) {
    const { error: failed } = await db.rpc('set_agency_ai', { p_agency: id, p_own: false })
    if (failed) throw failed
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const refused = await removeKeyOrModel(auth.db, null, await readBody(request))
    return refused ? NextResponse.json({ error: refused.error }, { status: refused.status }) : NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
