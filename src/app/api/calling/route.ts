// AI calling of one client (owner and admins).
// GET → CallingAnswer
// PUT { modelId } or { business, opening, script, … } → 200, from the next call on

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { paymentsReady } from '@/lib/billing/razorpay'
import { readSettings, type CallingAnswer, type CallSettings } from '@/lib/calling/calls'
import { balancesOf, callTotals, EMPTY, isPlatformAgency, listCalls, loadCalling } from '@/lib/calling/server'
import { requireFeature } from '@/lib/features/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const { data: account, error } = await db.from('accounts').select('agency_id').eq('id', accountId).single()
    if (error) throw error
    const [calling, balances, calls, totals, ours, money] = await Promise.all([
      loadCalling(db, accountId),
      balancesOf(db, [accountId]),
      listCalls(db, accountId),
      callTotals(db, account.agency_id),
      isPlatformAgency(db, account.agency_id),
      db.from('call_money').select('id, amount, kind, created_at, wallet:call_wallets!inner(account_id)')
        .eq('wallet.account_id', accountId).neq('kind', 'call').order('created_at', { ascending: false }).limit(10),
    ])
    if (money.error) throw money.error
    const month = totals.find((x) => x.account_id === accountId)
    return NextResponse.json({
      models: calling.models,
      settings: calling.settings,
      number: calling.number,
      ...(balances.get(accountId) ?? EMPTY),
      month: { minutes: month?.minutes ?? 0, charge: month?.charge ?? 0 },
      calls,
      money: money.data.map(({ id, amount, kind, created_at }) => ({ id, amount, kind, created_at })),
      // Online the money comes to the platform; other agencies take it in their own way.
      canPay: ours && paymentsReady(),
    } satisfies CallingAnswer)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('admin')
    await requireFeature(ctx, 'ai_calling')
    const db = supabaseAdmin()
    const bad = () => NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    const body = await request.json().catch(() => null)
    let change: Partial<CallSettings> | null
    if (body?.modelId !== undefined) {
      const { models } = await loadCalling(db, ctx.accountId)
      if (!models.some((m) => m.id === body.modelId)) return NextResponse.json({ error: getT('Api.calling')('no_model') }, { status: 409 })
      change = { model_id: body.modelId }
    } else change = readSettings(body)
    if (!change) return bad()
    const { error } = await db.from('call_settings').upsert({ account_id: ctx.accountId, ...change })
    // The hours: from before to, and inside what the law allows.
    if (error?.code === '23514') return NextResponse.json({ error: getT('Api.calling')('badHours') }, { status: 400 })
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
