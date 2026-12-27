import { after, NextResponse } from 'next/server'

import { requirePermission, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { runBroadcast } from '@/lib/whatsapp/broadcast-runner'

const t = getT('Api')

export const maxDuration = 300

const MAX_AHEAD_MS = 365 * 24 * 60 * 60 * 1000

/**
 * POST { scheduled_at: ISO time | null } — send a prepared broadcast at
 * that time, or now when it is null. Also moves one that is already
 * scheduled.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requirePermission('campaigns')
    const limit = await checkRateLimit(`broadcast-schedule:${userId}`, RATE_LIMITS.broadcast)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = (await request.json().catch(() => null)) as { scheduled_at?: unknown } | null
    const raw = body?.scheduled_at ?? null
    const at = typeof raw === 'string' ? new Date(raw) : null
    if (raw !== null) {
      const ahead = at ? at.getTime() - Date.now() : NaN
      if (!(ahead > 0 && ahead < MAX_AHEAD_MS)) {
        return NextResponse.json({ error: t('broadcast.badScheduleTime') }, { status: 400 })
      }
    }

    const now = new Date().toISOString()
    const { data, error } = await supabase
      .from('broadcasts')
      .update({
        status: at ? 'scheduled' : 'sending',
        scheduled_at: at ? at.toISOString() : null,
        updated_at: now,
      })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('server_delivery', true)
      .in('status', ['draft', 'scheduled'])
      .select('id')
    if (error) throw error
    if (!data || data.length === 0) {
      return NextResponse.json({ error: t('broadcast.alreadyStarted') }, { status: 409 })
    }

    if (!at) after(() => runBroadcast(supabaseAdmin(), accountId, id))
    return NextResponse.json({ ok: true }, { status: 202 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
