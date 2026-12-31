import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { zonedDayKey } from '@/lib/ai/usage-days'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadBills, thisMonth, usedSoFar } from '@/lib/billing/bills'
import { paymentsReady } from '@/lib/billing/razorpay'
import { NO_LIMITS, PERIODS, add, periodDays, readLimits, type SpendRow, type Spending } from '@/lib/billing/spend'
import { isPlatformAgency } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/** The page where the AI company shows what it charged. */
function billPage(provider: string | undefined, baseUrl: string | null | undefined): string | null {
  if (provider === 'openai') return 'https://platform.openai.com/usage'
  if (provider === 'anthropic') return 'https://console.anthropic.com/settings/usage'
  if (baseUrl?.includes('openrouter.ai')) return 'https://openrouter.ai/activity'
  return baseUrl?.includes('generativelanguage.googleapis.com') ? 'https://aistudio.google.com/usage' : null
}

/** GET ?period=month|last|week: what the account spent. Owner and admins. */
export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const asked = new URL(request.url).searchParams.get('period')
    const period = PERIODS.find((p) => p === asked) ?? 'month'
    // The tables have no policies: the role was checked just above.
    const db = supabaseAdmin()
    const zone = await db.rpc('spend_zone', { p_account: accountId })
    if (zone.error) throw zone.error
    const { from, to, before } = periodDays(period, zonedDayKey(new Date(), zone.data))

    const rowsOf = (p_from: string, p_to: string) => db.rpc('spend_rows', { p_accounts: [accountId], p_from, p_to })
    const month = thisMonth(zone.data)
    const [rows, old, details, limits, whatsapp, ai, used, bills, account, late] = await Promise.all([
      rowsOf(from, to),
      before ? rowsOf(before.from, before.to) : null,
      db.rpc('spend_details', { p_account: accountId, p_from: from, p_to: to }),
      db.from('spend_limits').select('total, whatsapp, ai, alert_at, whatsapp_stop, ai_stop, whatsapp_stopped, ai_stopped').eq('account_id', accountId).maybeSingle(),
      db.from('whatsapp_config').select('status, costs_synced_at').eq('account_id', accountId).maybeSingle(),
      db.from('ai_configs').select('provider, base_url, model_id').eq('account_id', accountId).maybeSingle(),
      usedSoFar(db, [accountId], month),
      loadBills(db, { accounts: [accountId] }),
      db.from('accounts').select('agency_id').eq('id', accountId).single(),
      db.rpc('ai_bill_late', { p_account: accountId }),
    ])
    const failed = rows.error ?? old?.error ?? details.error ?? limits.error ?? whatsapp.error ?? ai.error ?? account.error ?? late.error
    if (failed) throw failed
    const sum = (part: 'ai' | 'calling') => used.filter((x) => x.part === part).reduce((n, x) => n + x.cost, 0)
    const ownKey = !!ai.data && !ai.data.model_id
    return NextResponse.json({
      from,
      to,
      rows: rows.data as SpendRow[],
      before: before && { ...before, cost: add((old?.data ?? []) as SpendRow[]).cost },
      limits: limits.data ?? { ...NO_LIMITS, whatsapp_stopped: false, ai_stopped: false },
      details: details.data,
      whatsapp: { connected: whatsapp.data?.status === 'connected', syncedAt: whatsapp.data?.costs_synced_at ?? null },
      aiBill: ownKey ? billPage(ai.data?.provider, ai.data?.base_url) : null,
      ownKey,
      // Online the money comes to the platform; other agencies take it in their own way.
      monthly: { month, chatbot: sum('ai'), calling: sum('calling'), bills, canPay: paymentsReady() && (await isPlatformAgency(db, account.data!.agency_id)), stopped: late.data === true },
    } satisfies Spending)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT: the monthly limits. They count from this moment. */
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const limits = readLimits(await request.json().catch(() => null))
    if (!limits) return NextResponse.json({ error: t('billing.badLimit') }, { status: 400 })
    const { error } = await supabaseAdmin().rpc('save_spend_limits', { p_account: accountId, p: limits })
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
