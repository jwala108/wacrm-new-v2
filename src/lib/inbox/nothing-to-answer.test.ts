import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: h.context }))

import { noteClosingMessage } from './nothing-to-answer'

const AT = '2026-12-27T10:00:00.000Z'
const update = vi.fn()
const gte = vi.fn()
const db = {
  from: () => ({
    update: (values: unknown) => {
      update(values)
      const chain = Object.assign(Promise.resolve({ error: null }), {
        eq: () => chain,
        gte: (...args: unknown[]) => {
          gte(...args)
          return chain
        },
      })
      return chain
    },
  }),
} as unknown as SupabaseClient

describe('noteClosingMessage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('marks an "ok" after a person\'s answer by the time of the message', async () => {
    h.context.mockResolvedValue([
      { role: 'assistant', content: 'I will tell you when there is another one' },
      { role: 'user', content: 'Thik ha' },
    ])
    await noteClosingMessage(db, 'chat', AT)
    expect(update).toHaveBeenCalledWith({ nothing_to_answer_at: AT })
    expect(gte).not.toHaveBeenCalled()
  })

  it('keeps a question waiting, also in the same second as an "ok"', async () => {
    h.context.mockResolvedValue([
      { role: 'assistant', content: 'Share your link.' },
      { role: 'user', content: 'Ok' },
      { role: 'user', content: 'What next?' },
    ])
    await noteClosingMessage(db, 'chat', AT)
    expect(update).toHaveBeenCalledWith({ nothing_to_answer_at: null })
    expect(gte).toHaveBeenCalledWith('nothing_to_answer_at', AT)
  })

  it('never throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.context.mockRejectedValue(new Error('down'))
    await expect(noteClosingMessage(db, 'chat', AT)).resolves.toBeUndefined()
    expect(update).not.toHaveBeenCalled()
  })
})
