import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { readSettings } from '@/lib/ai/lead-score'
import { loadScoreSettings } from '@/lib/ai/score-reader'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/** GET /api/ai/lead-score  (any member) */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    return NextResponse.json(await loadScoreSettings(supabase, accountId))
  } catch (err) {
    console.error('[ai/lead-score GET] error:', err)
    return toErrorResponse(err)
  }
}

/** PUT /api/ai/lead-score  (admin+). Body: all the settings. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lead-score:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const settings = readSettings(await request.json().catch(() => null))
    if (!settings) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    const { error } = await supabase
      .from('lead_score_settings')
      .upsert({ account_id: accountId, ...settings, updated_at: new Date().toISOString() })
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[ai/lead-score PUT] error:', err)
    return toErrorResponse(err)
  }
}
