import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig, UnansweredQuestion } from './types'
import { ingestDocument, retrieveKnowledge, type IngestResult } from './knowledge'

// ============================================================
// The knowledge base as sections: one about the business, one per
// service or product. Each holds free text plus questions and answers.
// ============================================================

export type SectionKind = 'business' | 'service'

export interface KnowledgeQuestion {
  id: string
  question: string
  /** Null = a customer asked this and nobody has answered it yet. */
  answer: string | null
  asked_count: number
}

export interface KnowledgeSection {
  id: string
  kind: SectionKind
  title: string
  content: string
  is_active: boolean
  questions: KnowledgeQuestion[]
}

/** Title stored for the business section; the UI shows its own wording. */
export const BUSINESS_SECTION_TITLE = 'About the business'

/** Up to this size the whole knowledge base goes into every reply. */
export const FULL_KNOWLEDGE_MAX_CHARS = 24_000

const RETRIEVED_EXCERPTS = 8
const MAX_LISTED_OPEN_QUESTIONS = 10

/** All sections: business first, then services, oldest first. */
export async function loadKnowledgeSections(
  db: SupabaseClient,
  accountId: string
): Promise<KnowledgeSection[]> {
  const { data, error } = await db
    .from('ai_knowledge_documents')
    .select(
      'id, kind, title, content, is_active, questions:ai_knowledge_questions(id, question, answer, asked_count, created_at)'
    )
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })
  if (error) throw error

  type Row = Omit<KnowledgeSection, 'questions'> & {
    questions: (KnowledgeQuestion & { created_at: string })[] | null
  }
  const sections = ((data ?? []) as unknown as Row[]).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    is_active: row.is_active,
    questions: [...(row.questions ?? [])]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(({ id, question, answer, asked_count }) => ({
        id,
        question,
        answer,
        asked_count,
      })),
  }))
  return [
    ...sections.filter((s) => s.kind === 'business'),
    ...sections.filter((s) => s.kind !== 'business'),
  ]
}

/** What gets searched for a section: its text and its answered questions. */
export function sectionSearchText(
  section: Pick<KnowledgeSection, 'content' | 'questions'>
): string {
  const answers = section.questions
    .filter((q) => q.answer?.trim())
    .map((q) => `Q: ${q.question.trim()}\nA: ${q.answer!.trim()}`)
  return [section.content.trim(), ...answers].filter(Boolean).join('\n\n')
}

/** Rebuild the search index of one section. */
export async function indexSection(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  section: Pick<KnowledgeSection, 'id' | 'title' | 'content' | 'questions'>
): Promise<IngestResult> {
  return ingestDocument(
    db,
    accountId,
    config,
    section.id,
    sectionSearchText(section),
    section.title
  )
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function openQuestions(section: KnowledgeSection): string {
  const open = section.questions
    .filter((q) => !q.answer?.trim())
    .slice(-MAX_LISTED_OPEN_QUESTIONS)
    .map((q) => `- ${oneLine(q.question)}`)
  return open.length > 0 ? `Waiting for an answer from the team:\n${open.join('\n')}` : ''
}

function sectionBlock(section: KnowledgeSection, withText: boolean): string {
  return [
    `## ${oneLine(section.title)}`,
    withText ? sectionSearchText(section) : '',
    openQuestions(section),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * The knowledge base as prompt text. Switched-off services contribute
 * their name only, so the agent knows what not to talk about. `excerpts`
 * is set when the knowledge base is too large to include whole.
 */
export function formatKnowledge(sections: KnowledgeSection[], excerpts?: string[]): string {
  const active = sections.filter((s) => s.is_active)
  const off = sections.filter((s) => !s.is_active)
  const parts: string[] = []

  if (excerpts) {
    for (const s of active) parts.push(sectionBlock(s, s.kind === 'business'))
    if (excerpts.length > 0) {
      parts.push(`## Parts that match this chat\n\n${excerpts.join('\n\n---\n\n')}`)
    }
  } else {
    for (const s of active) {
      if (s.content.trim() || s.questions.length > 0 || s.kind === 'service') {
        parts.push(sectionBlock(s, true))
      }
    }
  }
  if (off.length > 0) {
    parts.push(
      `Not offered right now. Do not talk about, recommend or give details of: ${off
        .map((s) => oneLine(s.title))
        .join(', ')}. If the customer asks for one of these, say it is not available at the moment.`
    )
  }
  return parts.join('\n\n')
}

/**
 * Load the sections and build the prompt text for one chat. Small
 * knowledge bases go in whole, which cannot miss anything; large ones
 * fall back to searching for the parts that match `query`. Best-effort:
 * a failure gives an empty knowledge base, never a lost reply.
 */
export async function buildKnowledgeBlock(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  query: string
): Promise<{ text: string; sections: KnowledgeSection[] }> {
  try {
    const sections = await loadKnowledgeSections(db, accountId)
    if (sections.length === 0) return { text: '', sections }
    const full = formatKnowledge(sections)
    if (full.length <= FULL_KNOWLEDGE_MAX_CHARS) return { text: full, sections }
    const excerpts = await retrieveKnowledge(db, accountId, config, query, RETRIEVED_EXCERPTS)
    return { text: formatKnowledge(sections, excerpts), sections }
  } catch (err) {
    console.error('[ai knowledge] could not load the knowledge base:', err)
    return { text: '', sections: [] }
  }
}

/** The section a question belongs to: by name, else the business one. */
export function sectionForQuestion(
  sections: KnowledgeSection[],
  name: string | null
): KnowledgeSection | null {
  const wanted = name ? oneLine(name).toLowerCase() : ''
  const active = sections.filter((s) => s.is_active)
  return (
    active.find((s) => oneLine(s.title).toLowerCase() === wanted) ??
    active.find((s) => s.kind === 'business') ??
    null
  )
}

/**
 * Keep questions the agent could not answer, so a person can answer them
 * in Setup. Needs the service-role client. Never throws.
 */
export async function recordUnanswered(
  db: SupabaseClient,
  accountId: string,
  sections: KnowledgeSection[],
  unanswered: UnansweredQuestion[]
): Promise<void> {
  for (const item of unanswered.slice(0, 3)) {
    try {
      const sectionId =
        sectionForQuestion(sections, item.section)?.id ??
        (await ensureBusinessSection(db, accountId))
      const { error } = await db.rpc('record_ai_unanswered_question', {
        p_account_id: accountId,
        p_document_id: sectionId,
        p_question: item.question,
      })
      if (error) console.error('[ai knowledge] could not save a question:', error)
    } catch (err) {
      console.error('[ai knowledge] could not save a question:', err)
    }
  }
}

/** Id of the account's business section, created empty when missing. */
export async function ensureBusinessSection(
  db: SupabaseClient,
  accountId: string,
  createdBy: string | null = null
): Promise<string> {
  const find = async () => {
    const { data, error } = await db
      .from('ai_knowledge_documents')
      .select('id')
      .eq('account_id', accountId)
      .eq('kind', 'business')
      .maybeSingle()
    if (error) throw error
    return (data?.id as string | undefined) ?? null
  }
  const existing = await find()
  if (existing) return existing
  const { data, error } = await db
    .from('ai_knowledge_documents')
    .insert({
      account_id: accountId,
      created_by: createdBy,
      kind: 'business',
      title: BUSINESS_SECTION_TITLE,
      content: '',
    })
    .select('id')
    .single()
  if (error) {
    // Someone else created it at the same moment.
    const raced = error.code === '23505' ? await find() : null
    if (raced) return raced
    throw error
  }
  return data.id as string
}
