import { NextResponse } from 'next/server'

import { requireFeature } from '@/lib/features/server'
import { metaToken, stateOf } from '@/lib/ads/access'
import { adSettings, saveAdSettings } from '@/lib/ads/connection'
import { getAdAccount, type AdSettings } from '@/lib/ads/control'
import { logTeam } from '@/lib/account/log-team'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Which ad account, may it be changed from here, and how much a day at most. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ads')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const next: Partial<AdSettings> = {}
    if (typeof body.can_change === 'boolean') next.can_change = body.can_change
    if (typeof body.daily_limit === 'number' && body.daily_limit > 0 && body.daily_limit < 1e9) next.daily_limit = body.daily_limit
    if (typeof body.ad_account_id === 'string' && /^\d+$/.test(body.ad_account_id)) next.ad_account_id = body.ad_account_id
    if (!Object.keys(next).length) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

    if (next.ad_account_id) {
      const token = await metaToken(supabaseAdmin(), accountId)
      if (!token) return NextResponse.json({ error: 'not_connected' }, { status: 409 })
      try {
        await getAdAccount(next.ad_account_id, token)
      } catch (err) {
        return NextResponse.json({ error: stateOf(err) }, { status: 502 })
      }
    }
    await saveAdSettings(accountId, next)
    await logTeam(accountId, userId, 'Data', 'ad_settings')
    return NextResponse.json({ settings: await adSettings(supabase, accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
