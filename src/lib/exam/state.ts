import type { SupabaseClient } from '@supabase/supabase-js'

import { loadKnowledgeSections } from '@/lib/ai/sections'
import { goLive, nextModel, RUN_COLUMNS, type GoLive } from './golive'
import { loadExamSettings, loadQuestions } from './run'
import type { ExamModel, ExamQuestion, ExamRun, ExamScore, ExamSettings } from './types'

export interface OfferedModel {
  id: string
  name: string
  about: string
  price_read: number
  price_wrote: number
  billed: boolean
}

/** Everything the Exam screen starts with (GET /api/ai/exam). */
export interface ExamState {
  settings: ExamSettings
  questions: ExamQuestion[]
  sections: { id: string; kind: string; title: string; is_active: boolean }[]
  models: OfferedModel[]
  /** The account's own key answers customers, so its models are compared. */
  own_key: boolean
  /** Answers customers now, or after "Go live". Null: the AI is not connected. */
  model: ExamModel | null
  golive: GoLive
  /** Newest first. */
  runs: ExamRun[]
}

const PAST = 30

export async function withScores(db: SupabaseClient, runs: Omit<ExamRun, 'scores'>[]): Promise<ExamRun[]> {
  if (runs.length === 0) return []
  const { data, error } = await db.rpc('exam_scores', { p_runs: runs.map((r) => r.id) })
  if (error) throw error
  // Postgres sends long numbers as text.
  const scores = (data as Record<string, unknown>[]).map((s) =>
    Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'run_id' || k === 'live' || v === null ? v : Number(v)])) as unknown as ExamScore)
  return runs.map((run) => ({ ...run, scores: scores.filter((s) => s.run_id === run.id) }))
}

export async function examState(db: SupabaseClient, accountId: string): Promise<ExamState> {
  const [settings, questions, sections, offered, config, golive, runs] = await Promise.all([
    loadExamSettings(db, accountId),
    loadQuestions(db, accountId),
    loadKnowledgeSections(db, accountId, { draft: true }),
    db.rpc('ai_models_for', { p_account: accountId }),
    db.from('ai_configs').select('model_id, model, api_key, draft, sold:ai_models(name)').eq('account_id', accountId).maybeSingle(),
    goLive(db, accountId),
    db.from('exam_runs').select(RUN_COLUMNS).eq('account_id', accountId).order('created_at', { ascending: false }).limit(PAST),
  ])
  for (const { error } of [offered, config, runs]) if (error) throw error
  const models = offered.data as OfferedModel[]
  const next = nextModel(config.data as Parameters<typeof nextModel>[0])
  const sold = config.data?.sold as unknown as { name: string } | null
  return {
    settings,
    questions,
    sections: sections.map(({ id, kind, title, is_active }) => ({ id, kind, title, is_active })),
    models,
    own_key: Boolean(next?.model),
    model: next && { ...next, name: next.model ?? models.find((m) => m.id === next.id)?.name ?? sold?.name ?? '' },
    golive,
    runs: await withScores(db, runs.data as Omit<ExamRun, 'scores'>[]),
  }
}
