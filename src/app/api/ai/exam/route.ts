// AI Agent > Exam (owner and admins).
// GET → ExamState
// POST { models, with_live, again } → { id }; the answers are fetched after the reply
// POST { …, estimate: true } → { answers, cost } without starting anything
import { after, NextResponse } from 'next/server'

import { hasDraft } from '@/lib/ai/agent-draft'
import { modelConfig } from '@/lib/ai/config'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { estimate, examinerConfig, examItems, examText, ExamError, loadExamSettings, loadQuestions, startExam, workExams } from '@/lib/exam/run'
import { examState } from '@/lib/exam/state'
import { MAX_ANSWERS, MAX_MODELS, type ExamModel } from '@/lib/exam/types'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')
export const maxDuration = 300

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    return NextResponse.json(await examState(supabaseAdmin(), accountId))
  } catch (err) {
    return toErrorResponse(err)
  }
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const limit = await checkRateLimit(`ai-exam:${userId}`, body?.estimate ? RATE_LIMITS.adminRead : RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const db = supabaseAdmin()
    const [offered, live] = await Promise.all([
      db.rpc('ai_models_for', { p_account: accountId }),
      db.from('ai_configs').select('sold:ai_models(id, name)').eq('account_id', accountId).maybeSingle(),
    ])
    if (offered.error ?? live.error) throw offered.error ?? live.error
    // The model that answers customers may be asked also after it was switched off for new choices, as in modelConfig.
    const inUse = live.data?.sold as unknown as { id: string; name: string } | null | undefined
    const names = new Map([...(inUse ? [inUse] : []), ...(offered.data as { id: string; name: string }[])].map((m) => [m.id, m.name]))
    const chosen = (Array.isArray(body?.models) ? (body.models as { id?: unknown; model?: unknown }[]) : []).map((m): ExamModel | null =>
      typeof m?.id === 'string' && names.has(m.id)
        ? { id: m.id, name: names.get(m.id)! }
        : typeof m?.model === 'string' && m.model.trim() && m.model.length <= 200
          ? { model: m.model.trim(), name: m.model.trim() }
          : null)
    const models = chosen.filter((m) => m !== null)
    if (models.length === 0 || models.length !== chosen.length || models.length > MAX_MODELS
        || new Set(models.map((m) => m.id ?? m.model)).size !== models.length) return bad(t('ai.exam.chooseModels', { max: MAX_MODELS }))
    const isDraft = await hasDraft(db, accountId)
    const withLive = body.with_live === true && isDraft

    if (body.estimate) {
      const [settings, questions, text, examiner, configs] = await Promise.all([
        loadExamSettings(db, accountId), loadQuestions(db, accountId), examText(db, accountId, isDraft), examinerConfig(db, accountId),
        Promise.all(models.map((m) => modelConfig(db, accountId, m.id ? { id: m.id } : { name: m.model! }))),
      ])
      if (!examiner || configs.some((c) => !c)) return bad(t('ai.exam.errors.no_model'))
      const items = examItems(questions, settings)
      const texts = withLive ? 2 : 1
      return NextResponse.json({
        questions: questions.filter((q) => q.is_on).length,
        answers: items.length * models.length * texts,
        cost: estimate(text, items, configs.filter((c) => c !== null), examiner, texts),
      })
    }

    const id = await startExam(db, { accountId, userId, models, withLive, again: body.again === true, isDraft })
    after(() => workExams(db, id))
    return NextResponse.json({ id }, { status: 202 })
  } catch (err) {
    if (err instanceof ExamError) return bad(t(`ai.exam.errors.${err.code}`, { max: MAX_ANSWERS }), err.code === 'running' ? 409 : 400)
    return toErrorResponse(err)
  }
}
