import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { StoreError, storeError } from './errors'

// The locker for documents. Every file has a key of its own, so a changed
// ENCRYPTION_KEY only means locking the keys again, never the files.

const BUCKET = 'store-documents'
/** What one request to the app may carry is 4.5 MB on Vercel. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024

export function lockFile(bytes: Buffer): { locked: Buffer; key: string } {
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(bytes), cipher.final()])
  return { locked: Buffer.concat([iv, cipher.getAuthTag(), body]), key: encrypt(key.toString('hex')) }
}

export function openFile(locked: Buffer, key: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(decrypt(key), 'hex'), locked.subarray(0, 12))
  decipher.setAuthTag(locked.subarray(12, 28))
  return Buffer.concat([decipher.update(locked.subarray(28)), decipher.final()])
}

/** What the file really is, by its first bytes; the name and the browser may say anything. */
export function fileType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

export async function putFile(
  db: SupabaseClient, accountId: string, documentId: string, bytes: Buffer, name: string, source: 'link' | 'chat' | 'team',
): Promise<void> {
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new StoreError('too_big')
  const mime = fileType(bytes)
  if (!mime) throw new StoreError('file_type')
  const { locked, key } = lockFile(bytes)
  const path = `account-${accountId}/${randomUUID()}`
  const { error } = await db.storage.from(BUCKET).upload(path, locked, { contentType: 'application/octet-stream' })
  if (error) throw new Error(error.message)
  const { error: failed } = await db.rpc('receive_store_file', {
    p_document: documentId, p_account: accountId,
    p_file: { path, name: name.replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 200) || 'file', mime, size: bytes.length, file_key: key, source },
  })
  if (failed) {
    await db.storage.from(BUCKET).remove([path])
    throw storeError(failed)
  }
}

export async function readFile(db: SupabaseClient, file: { path: string; file_key: string }): Promise<Buffer> {
  const { data, error } = await db.storage.from(BUCKET).download(file.path)
  if (error) throw new Error(error.message)
  return openFile(Buffer.from(await data.arrayBuffer()), file.file_key)
}
