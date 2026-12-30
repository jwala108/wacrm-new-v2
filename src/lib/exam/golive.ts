import type { SupabaseClient } from '@supabase/supabase-js'

import { hasDraft, type AgentDraft } from '@/lib/ai/agent-draft'
import { examText } from './run'
import { PASS_MARK, type ExamModel, type ExamScore } from './types'

export interface GoLive {
  has_draft: boolean
  can: boolean
  /** Of the newest exam on exactly this draft, with the model that will answer. */
  score: number | null
  /** ask: no exam on this draft yet. failed: under the pass mark. off: the agent has no AI, so nothing can be asked. */
  why: 'ok' | 'ask' | 'failed' | 'off'
}

interface Config {
  model_id: string | null
  model: string | null
  api_key: string | null
  draft: AgentDraft | null
}

export const RUN_COLUMNS = 'id, created_at, finished_at, status, models, is_draft, with_live, text_hash, problem'

/** The model that answers customers after "Go live". */
export function nextModel(config: Config | null): Omit<ExamModel, 'name'> | null {
  if (!config) return null
  const chosen = config.draft?.model
  if (chosen) return 'id' in chosen ? { id: chosen.id } : { model: chosen.name }
  return config.model_id ? { id: config.model_id } : config.api_key && config.model ? { model: config.model } : null
}

export async function goLive(db: SupabaseClient, accountId: string): Promise<GoLive> {
  const [draft, { data: config, error }] = await Promise.all([
    hasDraft(db, accountId),
    db.from('ai_configs').select('model_id, model, api_key, draft').eq('account_id', accountId).maybeSingle(),
  ])
  if (error) throw error
  if (!draft) return { has_draft: false, can: false, score: null, why: 'ok' }
  const model = nextModel(config as Config | null)
  if (!model) return { has_draft: true, can: true, score: null, why: 'off' }

  const { hash } = await examText(db, accountId, true)
  const { data: runs, error: failed } = await db
    .from('exam_runs').select('id, models').eq('account_id', accountId).eq('status', 'done').eq('text_hash', hash)
    .order('created_at', { ascending: false }).limit(20)
  if (failed) throw failed
  for (const run of runs as { id: string; models: ExamModel[] }[]) {
    const at = run.models.findIndex((m) => (model.id ? m.id === model.id : m.model === model.model))
    if (at < 0) continue
    const { data, error: noScore } = await db.rpc('exam_scores', { p_runs: [run.id] })
    if (noScore) throw noScore
    const score = Number((data as ExamScore[]).find((s) => s.model === at && !s.live)?.score ?? 0)
    return { has_draft: true, can: score >= PASS_MARK, score, why: score >= PASS_MARK ? 'ok' : 'failed' }
  }
  return { has_draft: true, can: false, score: null, why: 'ask' }
}
