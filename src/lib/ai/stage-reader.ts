import type { SupabaseClient } from '@supabase/supabase-js'
import { stoppedByLimit } from '@/lib/billing/stopped'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { markLeadStage } from './stage-marking'

/** One run of the timer: two calls a chat fit in the route's 300 s. */
export const PER_RUN = 8
export const AT_ONCE = 4

interface Due {
  contact_id: string
  account_id: string
  conversation_id: string
  said_at: string
}

/**
 * Hold what customers wrote against the lead stage rules, whoever answers
 * them: the agent, a flow or a person. A chat that could not be read is tried
 * again after 15 minutes (migration 195).
 */
export async function checkDueStages(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('claim_stage_checks', { p_limit: PER_RUN })
  if (error) throw error
  const due = (data ?? []) as Due[]

  async function checkOne(chat: Due) {
    try {
      if ((await stoppedByLimit(db, 'ai', [chat.account_id])).size) return
      const config = await loadAiConfig(db, chat.account_id)
      if (!config) return
      const messages = await buildConversationContext(db, chat.conversation_id)
      if (messages.some((m) => m.role === 'user')) {
        await markLeadStage({
          db,
          config,
          accountId: chat.account_id,
          conversationId: chat.conversation_id,
          contactId: chat.contact_id,
          messages,
        })
      }
      const { error: saveError } = await db
        .from('lead_stage_reads')
        .update({ read_until: chat.said_at, claimed_at: null })
        .eq('conversation_id', chat.conversation_id)
      if (saveError) throw saveError
    } catch (err) {
      console.error('[ai stages] could not check a chat:', err instanceof Error ? err.message : err)
    }
  }

  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let chat = due.shift(); chat; chat = due.shift()) await checkOne(chat)
    }),
  )
}
