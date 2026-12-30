import type { SupabaseClient } from '@supabase/supabase-js'

import { hasDraft } from '@/lib/ai/agent-draft'
import { loadKnowledgeSections } from '@/lib/ai/sections'
import { nextModel } from '@/lib/exam/golive'
import type { ExamModel } from '@/lib/exam/types'
import { loadCustomers } from './run'
import type { LabCustomer, LabRun } from './types'

/** Everything the Lab screen starts with (GET /api/ai/lab). */
export interface LabState {
  customers: LabCustomer[]
  sections: { id: string; kind: string; title: string; is_active: boolean }[]
  /** Answers customers now, or after "Go live". Null: the AI is not connected. */
  model: ExamModel | null
  /** The account's own key answers customers; the test customers are always on the AI bill. */
  own_key: boolean
  has_draft: boolean
  /** Newest first. */
  runs: LabRun[]
}

const PAST = 30
export const RUN_COLUMNS = 'id, created_at, finished_at, status, language, model, is_draft, problem'

export async function withScores(db: SupabaseClient, runs: Omit<LabRun, 'scores' | 'cost'>[]): Promise<LabRun[]> {
  if (runs.length === 0) return []
  // 30 runs of 16 customers at most: fits in one answer of the database.
  const { data, error } = await db.from('lab_chats').select('run_id, customer_id, score, cost').in('run_id', runs.map((r) => r.id)).order('id')
  if (error) throw error
  return runs.map((run) => {
    const chats = data.filter((c) => c.run_id === run.id)
    return {
      ...run,
      cost: chats.reduce((n, c) => n + Number(c.cost), 0),
      scores: chats.filter((c) => c.score !== null).map(({ customer_id, score }) => ({ customer_id, score })),
    }
  })
}

export async function labModel(db: SupabaseClient, accountId: string): Promise<ExamModel | null> {
  const [offered, config] = await Promise.all([
    db.rpc('ai_models_for', { p_account: accountId }),
    db.from('ai_configs').select('model_id, model, api_key, draft, sold:ai_models(name)').eq('account_id', accountId).maybeSingle(),
  ])
  if (offered.error ?? config.error) throw offered.error ?? config.error
  const next = nextModel(config.data as Parameters<typeof nextModel>[0])
  const sold = config.data?.sold as unknown as { name: string } | null
  return next && { ...next, name: next.model ?? (offered.data as { id: string; name: string }[]).find((m) => m.id === next.id)?.name ?? sold?.name ?? '' }
}

export async function labState(db: SupabaseClient, accountId: string): Promise<LabState> {
  const [customers, sections, model, has_draft, runs] = await Promise.all([
    loadCustomers(db, accountId),
    loadKnowledgeSections(db, accountId, { draft: true }),
    labModel(db, accountId),
    hasDraft(db, accountId),
    db.from('lab_runs').select(RUN_COLUMNS).eq('account_id', accountId).order('created_at', { ascending: false }).limit(PAST),
  ])
  if (runs.error) throw runs.error
  return {
    customers,
    sections: sections.map(({ id, kind, title, is_active }) => ({ id, kind, title, is_active })),
    model,
    own_key: Boolean(model?.model),
    has_draft,
    runs: await withScores(db, runs.data as Omit<LabRun, 'scores' | 'cost'>[]),
  }
}
