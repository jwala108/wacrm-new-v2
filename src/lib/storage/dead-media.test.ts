import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { removeDeadMedia } from './dead-media'

const FOLDER = 'account-11111111-1111-4111-8111-111111111111'

function fakeDb(dead: { id: number; url: string }[], storageError: { message: string } | null = null) {
  const remove = vi.fn().mockResolvedValue({ error: storageError })
  const clear = vi.fn().mockResolvedValue({ error: null })
  const from = vi.fn(() => ({ remove }))
  const db = {
    rpc: vi.fn().mockResolvedValue({ data: dead, error: null }),
    storage: { from },
    from: () => ({ delete: () => ({ in: clear }) }),
  }
  return { db: db as unknown as SupabaseClient, from, remove, clear }
}

describe('removeDeadMedia', () => {
  it('deletes the files, then their notes', async () => {
    const f = fakeDb([
      { id: 1, url: `/api/media/chat-media/${FOLDER}/inbound/9-my%20file.pdf` },
      { id: 2, url: `/api/media/chat-media/${FOLDER}/../x.pdf` },
    ])
    await removeDeadMedia(f.db)
    expect(f.from).toHaveBeenCalledWith('chat-media')
    expect(f.remove).toHaveBeenCalledWith([`${FOLDER}/inbound/9-my file.pdf`])
    expect(f.clear).toHaveBeenCalledWith('id', [1, 2])
  })

  it('keeps the notes when storage fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fakeDb([{ id: 1, url: `/api/media/chat-media/${FOLDER}/a.jpg` }], { message: 'down' })
    await removeDeadMedia(f.db)
    expect(f.clear).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
