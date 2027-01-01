// The AI of an agency's clients, and their bills (its owner and admins).
// GET → AgencyAi
// POST → { models }: what the agency's own key can use
// PUT { uses_own } | { key } | { model } | { bill, paid }
// DELETE { key } | { model }
import { NextResponse } from 'next/server'

import { authorizeAgency, listClients } from '@/lib/admin/clients'
import { loadKeysAndModels, modelsOfKey, removeKeyOrModel, saveKey, saveModel, type KeysAndModels } from '@/lib/ai/model-admin'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { loadBills, markPaid, payPage, usedSoFar, type Bill } from '@/lib/billing/bills'
import { paymentsReady } from '@/lib/billing/razorpay'
import { isPlatformAgency } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'
import { siteBaseUrl } from '@/lib/site-url'

const t = getT('Api')
export const maxDuration = 60

export interface AgencyAi {
  /** The platform's models, with what they cost the client. */
  offered: { id: string; name: string; about: string; price_read: number; price_wrote: number }[]
  /** The platform lets this agency bring its own key. */
  own_key: boolean
  uses_own: boolean
  own: KeysAndModels
  /** This month until now, for the next bill. */
  clients: { id: string; name: string; chatbot: number; calling: number; you_pay: number }[]
  /** Of the clients. */
  bills: (Bill & { name: string })[]
  /** What the agency owes the platform. Null for the platform's own agency. */
  own_bills: Bill[] | null
  can_pay: boolean
}

type Body = Record<string, unknown>
const readBody = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Body
const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true, 'ai')
    if (auth instanceof Response) return auth
    const { db, agency, userId } = auth
    const [clients, ours, row, may, own, offered] = await Promise.all([
      listClients(db, userId),
      isPlatformAgency(db, agency.id),
      db.from('agencies').select('ai_uses_own').eq('id', agency.id).single(),
      db.rpc('may_use_own_ai_key', { p_agency: agency.id }),
      loadKeysAndModels(db, agency.id),
      db.from('ai_models').select('id, name, about, price_read, price_wrote, key:ai_model_keys!inner(agency_id)').is('key.agency_id', null).eq('is_on', true).order('price_read'),
    ])
    const failed = row.error ?? may.error ?? offered.error
    if (failed) throw failed
    const ids = clients.map((c) => c.accountId)
    const [used, bills, ownBills] = await Promise.all([usedSoFar(db, ids), loadBills(db, { accounts: ids }, 100), ours ? null : loadBills(db, { agencies: [agency.id] })])
    const sum = (id: string, part: 'ai' | 'calling', key: 'cost' | 'agency_cost') => used.filter((x) => x.account_id === id && x.part === part).reduce((n, x) => n + x[key], 0)
    return NextResponse.json({
      offered: offered.data!.map(({ id, name, about, price_read, price_wrote }) => ({ id, name, about, price_read, price_wrote })),
      own_key: may.data === true && !ours,
      uses_own: row.data!.ai_uses_own,
      own,
      clients: clients.map(({ accountId: id, name }) => ({
        id, name, chatbot: sum(id, 'ai', 'cost'), calling: sum(id, 'calling', 'cost'), you_pay: ours ? 0 : sum(id, 'ai', 'agency_cost') + sum(id, 'calling', 'agency_cost'),
      })),
      bills: bills.map((b) => ({ ...b, name: clients.find((c) => c.accountId === b.account_id)?.name ?? '' })),
      own_bills: ownBills,
      can_pay: paymentsReady(),
    } satisfies AgencyAi)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, 'ai')
    if (auth instanceof Response) return auth
    const { db, agency } = auth
    const body = await readBody(request)
    if (isUuid(body.pay)) {
      const bill = (await loadBills(db, { agencies: [agency.id] })).find((b) => b.id === body.pay && !b.paid_at)
      if (!bill || !paymentsReady()) return NextResponse.json({ error: t('billing.notPayable') }, { status: 409 })
      return NextResponse.json({ url: await payPage(db, bill, `${siteBaseUrl(request)}/admin/ai?paid=1`) })
    }
    if (!(await mayUse(db, agency.id))) return closed()
    const models = await modelsOfKey(db, agency.id, body)
    return Array.isArray(models) ? NextResponse.json({ models }) : NextResponse.json({ error: models!.error }, { status: models!.status })
  } catch (err) {
    return toErrorResponse(err)
  }
}

const closed = () => NextResponse.json({ error: t('ai.ownKeyClosed') }, { status: 403 })
async function mayUse(db: Parameters<typeof loadKeysAndModels>[0], agencyId: string) {
  const { data, error } = await db.rpc('may_use_own_ai_key', { p_agency: agencyId })
  if (error) throw error
  return data === true
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, 'ai')
    if (auth instanceof Response) return auth
    const { db, agency, userId } = auth
    const body = await readBody(request)
    const bad = (error = t('common.invalidRequestBody'), status = 400) => NextResponse.json({ error }, { status })
    const done = NextResponse.json({ ok: true })

    if (isUuid(body.bill) && typeof body.paid === 'boolean') {
      const { data, error } = await db.from('ai_bills').select('id, account:accounts!inner(agency_id)').eq('id', body.bill).eq('account.agency_id', agency.id).maybeSingle()
      if (error) throw error
      return data && (await markPaid(db, body.bill, body.paid, userId)) ? done : bad(t('billing.notPayable'), 409)
    }
    if (body.uses_own === false) {
      const { error } = await db.rpc('set_agency_ai', { p_agency: agency.id, p_own: false })
      if (error) throw error
      return done
    }
    if (!(await mayUse(db, agency.id))) return closed()
    if (body.uses_own === true) {
      if (!(await loadKeysAndModels(db, agency.id)).models.some((m) => m.is_on)) return bad(t('ai.addModelFirst'))
      const { error } = await db.rpc('set_agency_ai', { p_agency: agency.id, p_own: true })
      if (error) throw error
      return done
    }
    if (isObject(body.key) || isObject(body.model)) {
      const refused = isObject(body.key) ? await saveKey(db, agency.id, body.key) : await saveModel(db, agency.id, body.model as Body)
      return refused ? bad(refused.error, refused.status) : done
    }
    return bad()
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, 'ai')
    if (auth instanceof Response) return auth
    const refused = await removeKeyOrModel(auth.db, auth.agency.id, await readBody(request))
    return refused ? NextResponse.json({ error: refused.error }, { status: refused.status }) : NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
