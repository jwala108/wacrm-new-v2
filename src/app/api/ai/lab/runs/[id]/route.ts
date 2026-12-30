// One run of Lab (owner and admins).
// GET → { run, chats }; ?progress=1 → { status, done, all }
// PATCH { stop: true } or { chat, finding, state: 'added' | 'dismissed' | null }
import { NextResponse } from 'next/server'

import type { ExamProgress } from '@/app/api/ai/exam/runs/[id]/route'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { RUN_COLUMNS, withScores } from '@/lib/lab/state'
import { MAX_TURNS, scoreOf, type LabChat, type LabRun } from '@/lib/lab/types'

const t = getT('Api')
type Params = { params: Promise<{ id: string }> }

const notFound = () => NextResponse.json({ error: t('common.notFound') }, { status: 404 })

async function findRun(params: Params['params']) {
  const { accountId } = await requireRole('admin')
  const { id } = await params
  if (!isUuid(id)) return null
  const db = supabaseAdmin()
  const { data, error } = await db.from('lab_runs').select(RUN_COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw error
  return data && { db, run: data as Omit<LabRun, 'scores' | 'cost'> }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const found = await findRun(params)
    if (!found) return notFound()
    const { db, run } = found
    const { data, error } = await db
      .from('lab_chats').select('id, customer_id, customer, status, chat, parts, score, findings, summary, problem').eq('run_id', run.id).order('id')
    if (error) throw error
    const chats = data as LabChat[]
    if (new URL(request.url).searchParams.has('progress')) {
      const ended = (c: LabChat) => c.status === 'done' || c.status === 'error'
      // The steps of a chat are its messages and the judge.
      const steps = chats.reduce((n, c) => n + (ended(c) ? 1 : c.chat.length / (2 * MAX_TURNS + 1)), 0)
      return NextResponse.json({ status: run.status, done: chats.filter(ended).length, all: chats.length, percent: (steps / Math.max(chats.length, 1)) * 100 } satisfies ExamProgress)
    }
    const [scored] = await withScores(db, [run])
    return NextResponse.json({ run: scored, chats })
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
      const { error } = await db.from('lab_runs').update({ status: 'stopped', finished_at: new Date().toISOString(), setup: null }).eq('id', run.id).eq('status', 'running')
      if (error) throw error
      return NextResponse.json({ success: true })
    }
    if (!Number.isInteger(body?.chat) || !Number.isInteger(body.finding) || !['added', 'dismissed', null].includes(body.state)) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    const { data: chat, error } = await db.from('lab_chats').select('parts, findings').eq('run_id', run.id).eq('id', body.chat).eq('status', 'done').maybeSingle()
    if (error) throw error
    const findings = (chat?.findings ?? []) as LabChat['findings']
    if (!chat || !findings[body.finding]) return notFound()
    // shortcut: two people who mark mistakes of one chat in the same moment: the last one counts.
    findings[body.finding] = { ...findings[body.finding], state: body.state ?? undefined }
    const { error: failed } = await db.from('lab_chats').update({ findings, score: scoreOf(chat.parts, findings).score }).eq('id', body.chat)
    if (failed) throw failed
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
