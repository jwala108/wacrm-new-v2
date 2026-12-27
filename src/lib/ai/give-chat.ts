import type { SupabaseClient } from '@supabase/supabase-js'
import { notifyTeam } from './notify-team'

/**
 * Find the person for a chat that was just paused and tell them. Lead
 * sharing, when it is on; else the lead's owner, else `fallback`. When
 * nobody fits, the owners and admins are told. Never throws.
 */
export async function giveChatToTeam(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string
    fallback: string | null
  },
): Promise<void> {
  const { accountId, conversationId, contactId, fallback } = args
  const { data: given, error } = await db.rpc('hand_over_lead', {
    p_contact_id: contactId,
    p_conversation_id: conversationId,
    p_fallback: fallback,
  })
  if (error) console.error('[ai notify] could not hand the chat over:', error)
  const { user, waits } = (given ?? {}) as { user?: string | null; waits?: boolean }
  // `waits`: after hours, the lead is shared in the morning.
  if (user || waits) return
  await notifyTeam(db, { type: 'ai_handover', accountId, conversationId, contactId, userId: null })
}
