// AI calling as an agency sells it (its owner and admins).
// GET → AgencyCalling
// PUT { modelId, price, isOn } → 200, from the next call on

import { NextResponse } from 'next/server'

import { authorizeAgency, listClients } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { paymentsReady } from '@/lib/billing/razorpay'
import { readRupees } from '@/lib/calling/calls'
import { balancesOf, callTotals, EMPTY, isPlatformAgency, type Balance } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'

export interface AgencyCalling {
  /** `youPay` is also the least a client pays. */
  models: { id: string; name: string; about: string; hasSample: boolean; youPay: number; price: number; isOn: boolean }[]
  numbers: { phone: string; accountId: string | null }[]
  clients: ({ accountId: string; name: string; minutes: number; paid: number; youPaid: number } & Balance)[]
  /** Null for the platform's own agency, which pays nobody. */
  wallet: Balance | null
  canPay: boolean
}

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true)
    if (auth instanceof Response) return auth
    const { db, agency, userId } = auth
    const [clients, ours] = await Promise.all([listClients(db, userId), isPlatformAgency(db, agency.id)])
    const [models, own, numbers, balances, totals] = await Promise.all([
      db.from('call_models').select('id, name, about, price, has_sample').eq('is_on', true).eq('permitted', true).order('price'),
      db.from('agency_call_models').select('model_id, price, is_on').eq('agency_id', agency.id),
      db.from('call_numbers').select('phone, account_id').eq('agency_id', agency.id).order('phone'),
      balancesOf(db, clients.map((c) => c.accountId), [agency.id]),
      callTotals(db, agency.id),
    ])
    const failed = models.error ?? own.error ?? numbers.error
    if (failed) throw failed
    return NextResponse.json({
      models: models.data!.map((m) => {
        const mine = own.data!.find((x) => x.model_id === m.id)
        return { id: m.id, name: m.name, about: m.about, hasSample: m.has_sample, youPay: m.price, price: Math.max(mine?.price ?? 0, m.price), isOn: mine?.is_on ?? true }
      }),
      numbers: numbers.data!.map((n) => ({ phone: n.phone, accountId: n.account_id })),
      clients: clients.map(({ accountId, name }) => {
        const used = totals.find((x) => x.account_id === accountId)
        return { accountId, name, ...(balances.get(accountId) ?? EMPTY), minutes: used?.minutes ?? 0, paid: used?.charge ?? 0, youPaid: used?.agency_charge ?? 0 }
      }),
      wallet: ours ? null : (balances.get(agency.id) ?? EMPTY),
      canPay: paymentsReady(),
    } satisfies AgencyCalling)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency()
    if (auth instanceof Response) return auth
    const { db, agency } = auth
    const body = await request.json().catch(() => null)
    const price = readRupees(body?.price, 0.01, 1000)
    if (!isUuid(body?.modelId) || price === null || typeof body.isOn !== 'boolean') {
      return NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    }
    const { data: model, error } = await db.from('call_models').select('price').eq('id', body.modelId).eq('is_on', true).eq('permitted', true).maybeSingle()
    if (error) throw error
    if (!model) return NextResponse.json({ error: getT('Api.calling')('no_model') }, { status: 404 })
    if (price < model.price) return NextResponse.json({ error: getT('Api.calling')('tooCheap', { price: model.price }) }, { status: 400 })
    const { error: failed } = await db.from('agency_call_models').upsert({ agency_id: agency.id, model_id: body.modelId, price, is_on: body.isOn })
    if (failed) throw failed
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
