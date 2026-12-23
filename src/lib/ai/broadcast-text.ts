import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The text of the broadcast a customer replied to, found by Meta's id of
 * the message they answered. Null when it was not a broadcast. The values
 * filled in for each person are not stored, so they show as "…".
 * Best-effort: never throws.
 */
export async function broadcastTextFor(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
): Promise<string | null> {
  try {
    const { data: sent, error } = await db
      .from('broadcast_recipients')
      .select('broadcast:broadcasts!inner(account_id, template_name, template_language)')
      .eq('whatsapp_message_id', messageId)
      .eq('broadcast.account_id', accountId)
      .maybeSingle()
    if (error) throw error
    const broadcast = sent?.broadcast as unknown as
      | { template_name: string; template_language: string }
      | undefined
    if (!broadcast) return null

    const { data: templates, error: templateError } = await db
      .from('message_templates')
      .select('body_text, language')
      .eq('account_id', accountId)
      .eq('name', broadcast.template_name)
    if (templateError) throw templateError
    const template =
      templates?.find((row) => row.language === broadcast.template_language) ?? templates?.[0]
    return template?.body_text?.replace(/\{\{[A-Za-z0-9_]+\}\}/g, '…').trim() || null
  } catch (err) {
    console.error('[ai] could not load the broadcast a customer answered:', err)
    return null
  }
}
