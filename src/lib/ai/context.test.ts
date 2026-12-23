import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { alreadyAskedToWrite, buildConversationContext } from './context'

/** Minimal fake matching the query chain in buildConversationContext:
 *  from().select().eq().eq().order().limit() → { data, error }. */
function fakeDb(rows: unknown[]): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: rows, error: null }),
  }
  return chain as unknown as SupabaseClient
}

describe('buildConversationContext', () => {
  it('maps sender_type to role and returns chronological order', async () => {
    // DB returns newest-first (created_at DESC); the fn reverses it.
    const rows = [
      { sender_type: 'customer', content_text: 'third' },
      { sender_type: 'agent', content_text: 'second' },
      { sender_type: 'customer', content_text: 'first' },
    ]
    const out = await buildConversationContext(fakeDb(rows), 'conv-1')
    expect(out).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ])
  })

  it('treats bot messages as assistant', async () => {
    const out = await buildConversationContext(
      fakeDb([{ sender_type: 'bot', content_text: 'auto reply' }]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'assistant', content: 'auto reply' }])
  })

  it('drops empty / whitespace-only messages', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_text: '   ' },
        { sender_type: 'customer', content_text: null },
        { sender_type: 'customer', content_text: 'real' },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'user', content: 'real' }])
  })
})

describe('buildConversationContext: more than typed text', () => {
  const read = async (row: Record<string, unknown>) =>
    (await buildConversationContext(fakeDb([{ sender_type: 'customer', ...row }]), 'c')).map(
      (m) => m.content,
    )

  it('keeps the words sent with a photo or document', async () => {
    expect(await read({ content_type: 'image', content_text: 'Is this the one?' })).toEqual([
      '[Photo] Is this the one?',
    ])
    expect(await read({ content_type: 'document', content_text: 'bill.pdf' })).toEqual([
      '[Document] bill.pdf',
    ])
  })

  it('marks what has no words', async () => {
    expect(await read({ content_type: 'audio', content_text: null })).toEqual(['[Voice note]'])
    expect(
      await read({ content_type: 'image', content_text: null, media_type: 'image/webp' }),
    ).toEqual(['[Sticker]'])
  })

  it('reads button taps and templates as plain text', async () => {
    expect(await read({ content_type: 'interactive', content_text: 'Yes' })).toEqual(['Yes'])
    expect(await read({ content_type: 'template', content_text: 'Offer' })).toEqual(['Offer'])
  })
})

describe('alreadyAskedToWrite', () => {
  const chat = (...turns: string[]) =>
    turns.map((t) => ({
      role: t.startsWith('>') ? ('assistant' as const) : ('user' as const),
      content: t.replace(/^>/, ''),
    }))

  it('is true only for wordless messages on both sides of the answer', () => {
    expect(alreadyAskedToWrite(chat('[Photo]', '>Please write', '[Photo]', '[Photo]'))).toBe(true)
    expect(alreadyAskedToWrite(chat('[Photo]', '[Photo]'))).toBe(false)
    expect(alreadyAskedToWrite(chat('hi', '>Hello', '[Voice note]'))).toBe(false)
    expect(alreadyAskedToWrite(chat('[Photo]', '>Please write', 'the red one'))).toBe(false)
    expect(alreadyAskedToWrite(chat('[Photo]', '>Please write', '[Photo] the red one'))).toBe(false)
    expect(alreadyAskedToWrite([])).toBe(false)
  })
})
