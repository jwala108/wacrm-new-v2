// AI Agent > Lab (owner and admins).
// GET → LabState
// POST { language, customers: [id] } → { id }; the chats are held after the reply
// POST { …, estimate: true } → { cost: { agent, judge } | null } without starting anything
import { after, NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { estimate, LabError, planLab, startLab, workLabs } from '@/lib/lab/run'
import { labModel, labState } from '@/lib/lab/state'
import { isLanguage } from '@/lib/lab/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
export const maxDuration = 300

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    return NextResponse.json(await labState(supabaseAdmin(), accountId))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const limit = await checkRateLimit(`ai-lab:${userId}`, body?.estimate ? RATE_LIMITS.adminRead : RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    if (!isLanguage(body?.language) || !Array.isArray(body.customers)) return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })

    const db = supabaseAdmin()
    const model = await labModel(db, accountId)
    const plan = await planLab(db, accountId, model, body.customers)
    if (body.estimate) return NextResponse.json({ cost: estimate(plan.text, plan.customers.length, plan.agent, plan.judge) })
    const id = await startLab(db, { accountId, userId, model: model!, language: body.language, plan })
    after(() => workLabs(db, id))
    return NextResponse.json({ id }, { status: 202 })
  } catch (err) {
    if (err instanceof LabError) return NextResponse.json({ error: t(`ai.lab.errors.${err.code}`) }, { status: err.code === 'running' ? 409 : 400 })
    return toErrorResponse(err)
  }
}
