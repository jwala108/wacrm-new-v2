import type { SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// When the agent stands back in a chat, and when it starts again.
// All functions need the service-role client.
// ============================================================

const HOUR_MS = 3_600_000

/** True when `at` lies at least `hours` back. 0 hours means never. */
export function isPast(at: string | null, hours: number, now = Date.now()): boolean {
  return hours > 0 && at !== null && now - Date.parse(at) >= hours * HOUR_MS
}

/**
 * A team member wrote in a chat the agent answers: pause it there, so the
 * two never talk over each other. A chat assigned to someone is left
 * alone, the agent is already quiet in it. Never throws.
 */
export async function pauseForTeamReply(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<void> {
  try {
    const { data: config, error: configError } = await db
      .from('ai_configs')
      .select('is_active, auto_reply_enabled')
      .eq('account_id', accountId)
      .maybeSingle()
    if (configError) throw configError
    if (!config?.is_active || !config.auto_reply_enabled) return
    const { error } = await db
      .from('conversations')
      .update({ ai_autoreply_disabled: true })
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .eq('ai_autoreply_disabled', false)
      .is('assigned_agent_id', null)
    if (error) throw error
  } catch (err) {
    console.error('[ai pause] could not pause after a team reply:', err)
  }
}

/** When a team member last wrote here by hand. Templates, broadcasts and
 *  messages sent through the public API do not count. */
export async function lastTeamMessageAt(
  db: SupabaseClient,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'agent')
    .neq('content_type', 'template')
    .not('sender_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return (data?.[0]?.created_at as string | undefined) ?? null
}

/** When the agent itself last wrote here. */
export async function lastAiMessageAt(
  db: SupabaseClient,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('ai_generated', true)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return (data?.[0]?.created_at as string | undefined) ?? null
}

/**
 * Take a paused chat back when the team has been quiet for `hours`,
 * exactly like pressing "Resume AI". Returns whether the agent may reply.
 */
export async function takeBackIfQuiet(
  db: SupabaseClient,
  conversationId: string,
  pausedAt: string | null,
  hours: number,
): Promise<boolean> {
  if (!isPast(pausedAt, hours)) return false
  const teamAt = await lastTeamMessageAt(db, conversationId)
  if (teamAt && !isPast(teamAt, hours)) return false

  const { data: taken, error } = await db
    .from('conversations')
    .update({
      ai_autoreply_disabled: false,
      assigned_agent_id: null,
      ai_reply_count: 0,
      ai_handoff_summary: null,
    })
    .eq('id', conversationId)
    .eq('ai_autoreply_disabled', true)
    // Paused again in the meantime: that newer pause stands.
    .eq('ai_paused_at', pausedAt!)
    .select('id')
  if (error) throw error
  if (taken && taken.length > 0) return true

  // Another message arriving at the same moment may have done it already.
  const { data: now } = await db
    .from('conversations')
    .select('assigned_agent_id, ai_autoreply_disabled')
    .eq('id', conversationId)
    .maybeSingle()
  return Boolean(now && !now.ai_autoreply_disabled && !now.assigned_agent_id)
}

/**
 * The number of replies that count towards the limit. Starts again at 0
 * once the agent has not written here for `hours`.
 */
export async function currentReplyCount(
  db: SupabaseClient,
  conversationId: string,
  count: number,
  hours: number,
): Promise<number> {
  if (count === 0 || hours === 0) return count
  if (!isPast(await lastAiMessageAt(db, conversationId), hours)) return count
  const { error } = await db
    .from('conversations')
    .update({ ai_reply_count: 0 })
    .eq('id', conversationId)
    .eq('ai_reply_count', count)
  if (error) throw error
  return 0
}
