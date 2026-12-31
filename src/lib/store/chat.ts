import type { SupabaseClient } from '@supabase/supabase-js'

import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'

/** A few minutes spare, so a message cannot arrive just too late. */
const WINDOW_MS = 24 * 3_600_000 - 5 * 60_000

export interface Chat {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  /** They wrote in the last 24 hours, so more than a template may go out. */
  open: boolean
  whatsapp: boolean
  phone: string | null
}

export async function chatOf(db: SupabaseClient, accountId: string, contactId: string): Promise<Chat> {
  const [{ data: account, error }, { data: contact, error: failed }] = await Promise.all([
    db.from('accounts').select('owner_user_id').eq('id', accountId).single(),
    db.from('contacts').select('phone').eq('id', contactId).eq('account_id', accountId).single(),
  ])
  if (error || failed) throw new Error((error ?? failed)!.message)
  const { id } = await findOrCreateConversationRow(db, accountId, contactId, account.owner_user_id)
  const { data: chat, error: unread } = await db.from('conversations').select('last_inbound_at, channel').eq('id', id).single()
  if (unread) throw new Error(unread.message)
  return {
    accountId,
    userId: account.owner_user_id,
    conversationId: id,
    contactId,
    open: Boolean(chat.last_inbound_at) && Date.now() - Date.parse(chat.last_inbound_at) < WINDOW_MS,
    whatsapp: (chat.channel ?? 'whatsapp') === 'whatsapp',
    phone: contact.phone || null,
  }
}
