import type { SupabaseClient } from '@supabase/supabase-js'

import { loadKnowledgeSections } from './sections'
import { refreshSectionIndex } from './section-index'

// ============================================================
// The draft of the agent: what the team writes while the agent is answering
// customers waits here until "Go live" (migration 198). While the agent is
// off nobody can be hurt by a save, so then it is live at once, as before.
// "How it talks" can also be written into Live directly, without an exam.
// Every function needs the service-role client.
// ============================================================

export interface AgentDraft {
  prompt?: string | null
  /** A model of the platform or agency, or another one on the account's own key. */
  model?: { id: string } | { name: string }
}

export async function hasDraft(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data, error } = await db.rpc('has_ai_draft', { p_account: accountId })
  if (error) throw error
  return data === true
}

export async function savesToDraft(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data, error } = await db.from('ai_configs').select('is_active, auto_reply_enabled').eq('account_id', accountId).maybeSingle()
  if (error) throw error
  return (data?.is_active && data.auto_reply_enabled) || hasDraft(db, accountId)
}

/** Null when nothing is left that differs from the live row. */
export function mergeDraft<T extends object>(live: T, draft: Partial<T> | null, change: Partial<T>): Partial<T> | null {
  const merged = { ...draft, ...change }
  for (const key of Object.keys(merged) as (keyof T)[]) if (merged[key] === live[key]) delete merged[key]
  return Object.keys(merged).length > 0 ? merged : null
}

const TABLES = {
  section: { table: 'ai_knowledge_documents', columns: 'title, content, is_active' },
  question: { table: 'ai_knowledge_questions', columns: 'question, answer' },
} as const

/** False when there is no such row. Throws the database error, with its code. */
export async function draftChange(
  db: SupabaseClient,
  accountId: string,
  what: keyof typeof TABLES,
  id: string,
  change: Record<string, unknown> | 'delete',
): Promise<boolean> {
  const { table, columns } = TABLES[what]
  const row = () => db.from(table).select(`${columns}, draft, live`).eq('account_id', accountId).eq('id', id)
  const { data, error } = await row().maybeSingle()
  if (error) throw error
  if (!data) return false
  const { draft, live, ...now } = data as unknown as Record<string, unknown> & { draft: Record<string, unknown> | null; live: boolean }
  const write = db.from(table)
  const { error: failed } = await (change === 'delete'
    ? live
      ? write.update({ draft: { deleted: true } }).eq('id', id)
      : write.delete().eq('id', id)
    : live
      ? write.update({ draft: mergeDraft(now, draft, change) }).eq('id', id)
      : write.update(change).eq('id', id)
  ).eq('account_id', accountId)
  if (failed) throw failed
  return true
}

/** How it talks, and the model. */
export async function draftAgent(db: SupabaseClient, accountId: string, change: AgentDraft): Promise<void> {
  const { data, error } = await db.from('ai_configs').select('system_prompt, model_id, model, draft').eq('account_id', accountId).single()
  if (error) throw error
  const draft: AgentDraft = { ...(data.draft as AgentDraft | null), ...change }
  if ('prompt' in draft && (draft.prompt ?? null) === data.system_prompt) delete draft.prompt
  const model = draft.model
  if (model && ('id' in model ? model.id === data.model_id : !data.model_id && model.name === data.model)) delete draft.model
  const { error: failed } = await db
    .from('ai_configs').update({ draft: Object.keys(draft).length > 0 ? draft : null }).eq('account_id', accountId)
  if (failed) throw failed
}

/** Customers get the draft from now on. */
export async function publishDraft(db: SupabaseClient, accountId: string): Promise<void> {
  const { data, error } = await db.rpc('publish_ai_draft', { p_account: accountId })
  if (error) throw error
  for (const id of (data ?? []) as string[]) await refreshSectionIndex(db, accountId, id)
}

/** The same question twice in a section, as the draft stands. */
export async function questionTaken(db: SupabaseClient, accountId: string, sectionId: string, question: string, exceptId?: string): Promise<boolean> {
  const same = (text: string) => text.trim().toLowerCase()
  const section = (await loadKnowledgeSections(db, accountId, { draft: true })).find((s) => s.id === sectionId)
  return Boolean(section?.questions.some((q) => q.id !== exceptId && same(q.question) === same(question)))
}

/** A question with its answer, only in the draft for now. */
export async function addDraftQuestion(
  db: SupabaseClient,
  accountId: string,
  sectionId: string,
  question: string,
  answer: string,
): Promise<'taken' | 'no_section' | { id: string }> {
  const section = (await loadKnowledgeSections(db, accountId, { draft: true })).find((s) => s.id === sectionId)
  if (!section) return 'no_section'
  if (await questionTaken(db, accountId, sectionId, question)) return 'taken'
  const { data, error } = await db
    .from('ai_knowledge_questions')
    .insert({ account_id: accountId, document_id: sectionId, question, answer, live: false })
    .select('id')
    .single()
  if (!error) return { id: data.id as string }
  if (error.code !== '23505') throw error
  // Removed in the draft, and written again: the live one stays, with this answer.
  const { data: rows, error: failed } = await db
    .from('ai_knowledge_questions').select('id, question, answer, draft').eq('account_id', accountId).eq('document_id', sectionId)
  if (failed) throw failed
  const old = rows.find((r) => (r.draft as { deleted?: true } | null)?.deleted && r.question.trim().toLowerCase() === question.trim().toLowerCase())
  if (!old) return 'taken'
  const { error: kept } = await db
    .from('ai_knowledge_questions').update({ draft: mergeDraft({ question: old.question, answer: old.answer }, null, { question, answer }) }).eq('id', old.id)
  if (kept) throw kept
  return { id: old.id as string }
}
