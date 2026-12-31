import type { SupabaseClient } from '@supabase/supabase-js'

import { parseMediaUrl } from '@/lib/storage/media-ref'
import { accountOwnsMedia } from '@/lib/storage/media-access'
import { decrypt } from '@/lib/whatsapp/encryption'
import { downloadMedia, getMediaUrl, MediaTooLargeError } from '@/lib/whatsapp/meta-api'
import { StoreError } from './errors'
import { MAX_FILE_BYTES, putFile } from './files'

/**
 * A document that came in the chat goes into the locker, and out of the chat:
 * there anyone who reads the chat could open it, for as long as the chat is there.
 */
export async function moveChatFile(
  db: SupabaseClient, move: { accountId: string; contactId: string; messageId: string; documentId: string },
): Promise<void> {
  const { data: message, error } = await db.from('messages')
    .select('id, media_url, content_text, content_type, sender_type, conversation:conversations!inner(account_id, contact_id)')
    .eq('id', move.messageId).eq('conversation.account_id', move.accountId).eq('conversation.contact_id', move.contactId).eq('sender_type', 'customer')
    .in('content_type', ['image', 'document']).maybeSingle()
  if (error) throw new Error(error.message)
  if (!message?.media_url) throw new StoreError('file_gone')

  const stored = parseMediaUrl(message.media_url)
  let bytes: Buffer
  if (stored) {
    if (!(await accountOwnsMedia(stored.owner, move.accountId))) throw new StoreError('file_gone')
    const { data, error: gone } = await db.storage.from(stored.bucket).download(stored.path)
    if (gone) throw new StoreError('file_gone')
    bytes = Buffer.from(await data.arrayBuffer())
  } else {
    const mediaId = /^\/api\/whatsapp\/media\/(\w+)/.exec(message.media_url)?.[1]
    if (!mediaId) throw new StoreError('file_gone')
    const { data: config } = await db.from('whatsapp_config').select('access_token').eq('account_id', move.accountId).single()
    const accessToken = decrypt(config!.access_token)
    try {
      const { url } = await getMediaUrl({ mediaId, accessToken })
      bytes = (await downloadMedia({ downloadUrl: url, accessToken, maxBytes: MAX_FILE_BYTES })).buffer
    } catch (err) {
      throw new StoreError(err instanceof MediaTooLargeError ? 'too_big' : 'file_gone')
    }
  }
  await putFile(db, move.accountId, move.documentId, bytes, 'From the chat', 'chat')
  const { error: failed } = await db.from('messages').update({ media_url: null, content_type: 'text', content_text: 'Document, moved to the order' }).eq('id', message.id)
  if (failed) throw new Error(failed.message)
  if (stored) {
    const { error: left } = await db.storage.from(stored.bucket).remove([stored.path])
    if (left) console.error('[store] the chat file is still in storage:', left.message)
  }
}
