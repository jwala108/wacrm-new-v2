import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { readExamSettings } from '@/lib/exam/read'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** PUT ExamSettings (owner and admins). */
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-exam-edit:${userId}`, RATE_LIMITS.adminRead)
    if (!limit.success) return rateLimitResponse(limit)
    const settings = readExamSettings(await request.json().catch(() => null))
    if (!settings) return NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    const { error } = await supabaseAdmin().from('exam_settings').upsert({ account_id: accountId, ...settings })
    if (error) throw error
    return NextResponse.json(settings)
  } catch (err) {
    return toErrorResponse(err)
  }
}
