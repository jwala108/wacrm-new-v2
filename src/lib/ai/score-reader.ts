import { stoppedByLimit } from '@/lib/billing/stopped'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig } from './config'
import { messageText } from './context'
import { callProvider } from './generate'
import {
  DEFAULT_RULES,
  DEFAULT_SETTINGS,
  scoreChat,
  scorePrompt,
  type ScoreReason,
  type ScoreSettings,
  type TimedMessage,
} from './lead-score'
import type { AiConfig } from './types'
import { logAiUsage } from './usage'

const READ_MESSAGES = 60
/** Counts the model's thinking too. */
const MAX_TOKENS = 4_000
export const CALL_MS = 60_000
/** One run of the timer: one call a chat fits in the route's 300 s. */
export const PER_RUN = 16
export const AT_ONCE = 4

export async function loadScoreSettings(db: SupabaseClient, accountId: string): Promise<ScoreSettings> {
  const { data, error } = await db
    .from('lead_score_settings')
    .select('enabled, hot, warm, rules, goals, quiet')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw error
  return (data as ScoreSettings | null) ?? DEFAULT_SETTINGS
}

/** The services the agent sells, each with its goal. */
export async function loadGoals(db: SupabaseClient, accountId: string, settings: ScoreSettings) {
  const { data, error } = await db
    .from('ai_knowledge_documents')
    .select('id, title')
    .eq('account_id', accountId)
    .eq('kind', 'service')
    .eq('is_active', true)
    .eq('live', true)
  if (error) throw error
  return (data ?? []).map((s) => ({ title: s.title as string, goal: settings.goals[s.id as string] ?? '' }))
}

/** Read one chat with these rules. Null when the model gave no usable answer. */
export async function readScore(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    config: AiConfig
    settings: ScoreSettings
    services: { title: string; goal: string }[]
  },
): Promise<{ points: number | null; reasons: ScoreReason[] } | null> {
  const { accountId, conversationId, config, settings, services } = args
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text, media_type, created_at')
    .eq('conversation_id', conversationId)
    .neq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(READ_MESSAGES)
  if (error) throw error
  const messages = (data ?? [])
    .reverse()
    .map((m): TimedMessage => ({
      role: m.sender_type === 'customer' ? 'user' : 'assistant',
      content: messageText(m),
      at: m.created_at,
    }))
    .filter((m) => m.content)
  if (!messages.some((m) => m.role === 'user')) return { points: null, reasons: [] }

  const rules = settings.rules ?? DEFAULT_RULES
  const result = await callProvider({
    config,
    systemPrompt: scorePrompt(rules, services),
    messages: [
      {
        role: 'user',
        content: `The chat:\n\n${messages
          .map((m) => `${m.role === 'user' ? 'CUSTOMER' : 'BUSINESS'}: ${m.content.replace(/\s+/g, ' ').trim()}`)
          .join('\n')}`,
      },
    ],
    maxTokens: MAX_TOKENS,
    timeoutMs: CALL_MS,
  })
  await logAiUsage(db, {
    accountId,
    conversationId,
    mode: 'lead_score',
    config,
    usage: result.usage,
  })
  return scoreChat(result.text, rules, messages)
}

interface Due {
  contact_id: string
  account_id: string
  conversation_id: string
  said_at: string
}

/** Score the leads that wrote something new. A failed one is tried again after 15 minutes. */
export async function scoreDueLeads(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('claim_lead_scores', { p_limit: PER_RUN })
  if (error) throw error
  const due = (data ?? []) as Due[]

  const setups = new Map<string, Promise<Omit<Parameters<typeof readScore>[1], 'conversationId'> | null>>()
  const setupOf = (accountId: string) => {
    if (!setups.has(accountId)) {
      setups.set(
        accountId,
        (async () => {
          if ((await stoppedByLimit(db, 'ai', [accountId])).size) return null
          const [config, settings] = await Promise.all([loadAiConfig(db, accountId), loadScoreSettings(db, accountId)])
          return config && { accountId, config, settings, services: await loadGoals(db, accountId, settings) }
        })(),
      )
    }
    return setups.get(accountId)!
  }

  async function scoreOne(lead: Due) {
    try {
      const setup = await setupOf(lead.account_id)
      const score = setup && (await readScore(db, { ...setup, conversationId: lead.conversation_id }))
      if (!score) return
      const { error: saveError } = await db
        .from('lead_scores')
        .update({ ...score, read_until: lead.said_at, claimed_at: null })
        .eq('contact_id', lead.contact_id)
      if (saveError) throw saveError
    } catch (err) {
      console.error('[lead score] could not read a chat:', err instanceof Error ? err.message : err)
    }
  }

  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let lead = due.shift(); lead; lead = due.shift()) await scoreOne(lead)
    }),
  )
}
