import type { SupabaseClient } from '@supabase/supabase-js'

import { closingKind } from '@/lib/ai/closing'
import { buildConversationContext } from '@/lib/ai/context'

/**
 * Decide whether the customer's newest messages need an answer: an "ok" or
 * "thanks" after our reply does not. Also when a person handles the chat.
 * Needs the service-role client. Never throws: a chat then keeps waiting.
 */
export async function noteClosingMessage(
  db: SupabaseClient,
  conversationId: string,
  receivedAt: string,
): Promise<void> {
  try {
    const closing = closingKind(await buildConversationContext(db, conversationId))
    const chat = db
      .from('conversations')
      .update({ nothing_to_answer_at: closing ? receivedAt : null })
      .eq('id', conversationId)
    // A question in the same second as an "ok", or one that arrives late,
    // must not hide behind it.
    const { error } = await (closing ? chat : chat.gte('nothing_to_answer_at', receivedAt))
    if (error) throw error
  } catch (err) {
    console.error('[inbox] could not judge a customer message:', err)
  }
}

/** The AI chose to say nothing to this message, unless a newer one came. */
export async function noteAiSilence(
  db: SupabaseClient,
  conversationId: string,
  inboundMessageId: string,
): Promise<void> {
  const { data, error } = await db
    .from('messages')
    .select('message_id, created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  const newest = data?.[0]
  if (newest?.message_id !== inboundMessageId) return
  const { error: updateError } = await db
    .from('conversations')
    .update({ nothing_to_answer_at: newest.created_at })
    .eq('id', conversationId)
  if (updateError) throw updateError
}
