import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig, UnansweredQuestion } from './types'
import { ingestDocument, retrieveKnowledge, type IngestResult } from './knowledge'
import { withPriceList } from '@/lib/store/ai'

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
  /** Differs from what customers get now; only in the draft. */
  changed?: boolean
}

/** Title stored for the business section; the UI shows its own wording. */
export const BUSINESS_SECTION_TITLE = 'About the business'

/** Up to this size the whole knowledge base goes into every reply. */
export const FULL_KNOWLEDGE_MAX_CHARS = 24_000

const RETRIEVED_EXCERPTS = 8
const MAX_LISTED_OPEN_QUESTIONS = 10

/** What a draft changes; see migration 198. */
interface Drafted<T> {
  draft: (Partial<T> & { deleted?: true }) | null
  live: boolean
}
type DocumentRow = Omit<KnowledgeSection, 'questions'> &
  Drafted<Pick<KnowledgeSection, 'title' | 'content' | 'is_active'>> & {
    questions: (KnowledgeQuestion & { created_at: string } & Drafted<Pick<KnowledgeQuestion, 'question' | 'answer'>>)[] | null
  }

/** Of a draft only what it may change: the account's admins can write that column themselves. */
function drafted<T extends object, K extends keyof T>(row: Drafted<Pick<T, K>>, keys: readonly K[]): Partial<Pick<T, K>> {
  return Object.fromEntries(keys.flatMap((key) => (row.draft && key in row.draft ? [[key, row.draft[key]]] : []))) as Partial<Pick<T, K>>
}

/**
 * All sections: business first, then services, oldest first. As customers get
 * them, or with `draft` as they will be after the next "Go live".
 */
export async function loadKnowledgeSections(
  db: SupabaseClient,
  accountId: string,
  { draft = false }: { draft?: boolean } = {}
): Promise<KnowledgeSection[]> {
  const { data, error } = await db
    .from('ai_knowledge_documents')
    .select(
      'id, kind, title, content, is_active, draft, live, questions:ai_knowledge_questions(id, question, answer, asked_count, created_at, draft, live)'
    )
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })
  if (error) throw error

  const isIn = (row: Drafted<unknown>) => (draft ? !row.draft?.deleted : row.live !== false)
  const differs = (row: Drafted<unknown>) => row.draft != null || row.live === false
  const sections = ((data ?? []) as unknown as DocumentRow[]).filter(isIn).map((row): KnowledgeSection => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    is_active: row.is_active,
    ...(draft && drafted<KnowledgeSection, 'title' | 'content' | 'is_active'>(row, ['title', 'content', 'is_active'])),
    ...(draft && (differs(row) || row.questions?.some(differs)) ? { changed: true } : {}),
    questions: [...(row.questions ?? [])]
      .filter(isIn)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((q) => ({
        id: q.id,
        question: q.question,
        answer: q.answer,
        asked_count: q.asked_count,
        ...(draft && drafted<KnowledgeQuestion, 'question' | 'answer'>(q, ['question', 'answer'])),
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

/** The text that is the same for every chat; `search`: parts for each chat still have to be found. */
export function knowledgeText(sections: KnowledgeSection[]): { text: string; search: boolean } {
  if (sections.length === 0) return { text: '', search: false }
  const full = formatKnowledge(sections)
  if (full.length <= FULL_KNOWLEDGE_MAX_CHARS) return { text: full, search: false }
  // The search index holds what is live, so what a draft changes goes in whole.
  // shortcut: up to this many characters of it, enough for any one edit.
  const newer = sections.filter((s) => s.changed && s.is_active && s.kind !== 'business').map(sectionSearchTextWithTitle).join('\n\n')
  const text = formatKnowledge(sections, [])
  return {
    text: newer ? `${text}\n\n# Newest text. Where another part says something else, this is right.\n\n${newer.slice(0, FULL_KNOWLEDGE_MAX_CHARS)}` : text,
    search: true,
  }
}

const sectionSearchTextWithTitle = (s: KnowledgeSection) => `## ${oneLine(s.title)}\n\n${sectionSearchText(s)}`

/** A large knowledge base, with the parts that match this chat. */
export async function withExcerpts(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  text: string,
  query: string
): Promise<string> {
  const found = await retrieveKnowledge(db, accountId, config, query, RETRIEVED_EXCERPTS)
  return found.length > 0 ? `${text}\n\n## Parts that match this chat\n\n${found.join('\n\n---\n\n')}` : text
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
  query: string,
  opts: { draft?: boolean } = {}
): Promise<{ text: string; sections: KnowledgeSection[]; shop: Pick<Awaited<ReturnType<typeof withPriceList>>, 'store' | 'items'> }> {
  let text = ''
  let sections: KnowledgeSection[] = []
  try {
    sections = await loadKnowledgeSections(db, accountId, opts)
    const known = knowledgeText(sections)
    text = known.search ? await withExcerpts(db, accountId, config, known.text, query) : known.text
  } catch (err) {
    console.error('[ai knowledge] could not load the knowledge base:', err)
  }
  const { text: withPrices, ...shop } = await withPriceList(accountId, text, query)
  return { text: withPrices, sections, shop }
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
