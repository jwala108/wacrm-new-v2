import type { SupabaseClient } from '@supabase/supabase-js'

export type AiNotificationType = 'ai_handover' | 'ai_failed'

/** Stored in English; the notifications page shows its own translation. */
const COPY: Record<AiNotificationType, { title: string; body: string }> = {
  ai_handover: {
    title: 'A chat needs your team',
    body: 'The AI agent passed a chat to the team',
  },
  ai_failed: {
    title: 'The AI agent could not reply',
    body: 'A customer is waiting for an answer',
  },
}

/**
 * Tell the team about a chat: the chosen person, else every owner and
 * admin. Someone who has not read the last one about the same chat gets no
 * second one. Needs the service-role client. Never throws.
 */
export async function notifyTeam(
  db: SupabaseClient,
  args: {
    type: AiNotificationType
    accountId: string
    conversationId: string
    contactId: string
    /** Only this member; null for owners and admins. */
    userId: string | null
  },
): Promise<void> {
  const { type, accountId, conversationId, contactId, userId } = args
  try {
    const members = db.from('profiles').select('user_id').eq('account_id', accountId)
    const { data: people, error: peopleError } = await (userId
      ? members.eq('user_id', userId)
      : members.in('account_role', ['owner', 'admin']))
    if (peopleError) throw peopleError

    const { data: unread, error: unreadError } = await db
      .from('notifications')
      .select('user_id')
      .eq('conversation_id', conversationId)
      .eq('type', type)
      .is('read_at', null)
    if (unreadError) throw unreadError

    const told = new Set((unread ?? []).map((n) => n.user_id as string))
    const rows = (people ?? [])
      .map((p) => p.user_id as string)
      .filter((id) => !told.has(id))
      .map((id) => ({
        account_id: accountId,
        user_id: id,
        type,
        conversation_id: conversationId,
        contact_id: contactId,
        ...COPY[type],
      }))
    if (rows.length === 0) return
    const { error } = await db.from('notifications').insert(rows)
    if (error) throw error
  } catch (err) {
    console.error('[ai notify] could not notify the team:', err)
  }
}
