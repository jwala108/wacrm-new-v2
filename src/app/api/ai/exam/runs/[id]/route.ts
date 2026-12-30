// One exam (owner and admins).
// GET → { run, answers }; ?progress=1 → { status, done, all, cost }
// PATCH { stop: true } or { answer, by_hand: true | false | null }
import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { RUN_COLUMNS } from '@/lib/exam/golive'
import { withScores } from '@/lib/exam/state'
import type { ExamAnswer, ExamRun } from '@/lib/exam/types'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { isUuid } from '@/lib/api/v1/pagination'

const t = getT('Api')
type Params = { params: Promise<{ id: string }> }
export interface ExamProgress {
  status: ExamRun['status']
  done: number
  all: number
  /** Of the whole work, when it says more than `done`: the chats of Lab go on side by side. */
  percent?: number
}

const notFound = () => NextResponse.json({ error: t('common.notFound') }, { status: 404 })

async function findRun(params: Params['params']) {
  const { accountId } = await requireRole('admin')
  const { id } = await params
  if (!isUuid(id)) return null
  const db = supabaseAdmin()
  const { data, error } = await db.from('exam_runs').select(RUN_COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw error
  return data && { db, run: data as Omit<ExamRun, 'scores'> }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const found = await findRun(params)
    if (!found) return notFound()
    const { db, run } = found
    if (new URL(request.url).searchParams.has('progress')) {
      const count = (all: boolean) => {
        const query = db.from('exam_answers').select('id', { count: 'exact', head: true }).eq('run_id', run.id)
        return all ? query : query.in('status', ['done', 'error'])
      }
      const [all, done] = await Promise.all([count(true), count(false)])
      if (all.error ?? done.error) throw all.error ?? done.error
      return NextResponse.json({ status: run.status, done: done.count ?? 0, all: all.count ?? 0 } satisfies ExamProgress)
    }
    const [[scored], { data, error }] = await Promise.all([
      withScores(db, [run]),
      db.from('exam_answers')
        .select('id, question_id, item, model, live, status, answer, chat, results, passed, by_hand, why, fix, quality, ms, reply_cost, reused')
        .eq('run_id', run.id).order('id').limit(1000),
    ])
    if (error) throw error
    return NextResponse.json({ run: scored, answers: data as ExamAnswer[] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const found = await findRun(params)
    if (!found) return notFound()
    const { db, run } = found
    const body = await request.json().catch(() => null)
    if (body?.stop === true) {
      const { error } = await db.from('exam_runs').update({ status: 'stopped', finished_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'running')
      if (error) throw error
      return NextResponse.json({ success: true })
    }
    if (!Number.isInteger(body?.answer) || ![true, false, null].includes(body.by_hand)) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    const { data, error } = await db
      .from('exam_answers').update({ by_hand: body.by_hand }).eq('run_id', run.id).eq('id', body.answer).in('status', ['done', 'error']).select('id').maybeSingle()
    if (error) throw error
    return data ? NextResponse.json({ success: true }) : notFound()
  } catch (err) {
    return toErrorResponse(err)
  }
}
