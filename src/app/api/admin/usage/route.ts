import { NextResponse } from 'next/server'

import { authorizeAgency, listClients } from '@/lib/admin/clients'
import { zonedDayKey } from '@/lib/ai/usage-days'
import { toErrorResponse } from '@/lib/auth/account'
import { periodDays } from '@/lib/billing/spend'

export interface ClientSpend {
  accountId: string
  name: string
  isYou: boolean
  whatsapp: number
  ai: number
  calling: number
  limit: number | null
  /** Something is paused because its own limit is reached. */
  stopped: boolean
}

/** What every client of the agency spent this month. Agency owner and admins. */
export async function GET() {
  try {
    const auth = await authorizeAgency(true, true, 'usage')
    if (auth instanceof Response) return auth
    const { db, userId } = auth
    const clients = await listClients(db, userId)
    const ids = clients.map((c) => c.accountId)
    // One calendar for the whole table; each client's days are still its own.
    const { from, to } = periodDays('month', zonedDayKey(new Date(), 'Asia/Kolkata'))
    const [totals, limits] = await Promise.all([
      db.rpc('spend_totals', { p_accounts: ids, p_from: from, p_to: to }),
      db.from('spend_limits').select('account_id, total, whatsapp_stopped, ai_stopped').in('account_id', ids),
    ])
    if (totals.error || limits.error) throw totals.error ?? limits.error
    const totalOf = new Map((totals.data as { account_id: string; whatsapp: number; ai: number; calling: number }[]).map((r) => [r.account_id, r]))
    const answer: ClientSpend[] = clients.map(({ accountId, name, isYou }) => {
      const limit = limits.data.find((l) => l.account_id === accountId)
      const spent = totalOf.get(accountId)
      return {
        accountId,
        name,
        isYou,
        whatsapp: spent?.whatsapp ?? 0,
        ai: spent?.ai ?? 0,
        calling: spent?.calling ?? 0,
        limit: limit?.total ?? null,
        stopped: Boolean(limit?.whatsapp_stopped || limit?.ai_stopped),
      }
    })
    return NextResponse.json({ from, clients: answer })
  } catch (err) {
    return toErrorResponse(err)
  }
}
