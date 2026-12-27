import { describe, expect, it } from 'vitest'
import { closingKind } from './closing'

const after = (before: string, ...said: string[]) =>
  closingKind([
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: before },
    ...said.map((content) => ({ role: 'user' as const, content })),
  ])

const TOLD = 'Open the refer section in the app and share your link.'
const ASKED = 'Shall I send you the link?'

describe('closingKind', () => {
  it('is silent on emojis, also after a question', () => {
    for (const e of ['🖕🏼🖕🏼', '🫩', '❤️ 🙏', '👨‍👩‍👧', '[Sticker]']) {
      expect(after(TOLD, e)).toBe('silent')
      expect(after(ASKED, e)).toBe('silent')
    }
    expect(after(TOLD, '👍')).toBe('silent')
  })

  it('takes 👍 after a question as an answer', () => {
    expect(after(ASKED, '👍🏼')).toBeNull()
  })

  it('is short on a closing word', () => {
    for (const w of ['Okay', 'ok sir', 'Kk', 'thik', 'Thik h', 'theek hai', 'Done', 'Ho gaya', 'ok 👍', 'No', 'ठीक है', 'Okok', 'Thik ha', 'Thanku', 'Thank u', 'Byy']) {
      expect(after(TOLD, w), w).toBe('short')
    }
    for (const w of ['nahi chahiye', 'Nhi chahiye', 'Not interested', 'not intrested', "I'm not interested.", 'No thanks', 'Bye', 'Nahi krna mujhe']) {
      expect(after(TOLD, w), w).toBe('short')
      expect(after(ASKED, w), w).toBe('short')
    }
    expect(after(ASKED, 'No', 'Bye')).toBe('short')
  })

  it('lets "ok" and "no" answer a question', () => {
    expect(after(ASKED, 'ok')).toBeNull()
    expect(after(ASKED, 'No')).toBeNull()
    expect(after('Register ho gaya?', 'done')).toBeNull()
  })

  it('takes "done" after a link as news', () => {
    const link = 'Register from this: https://example.com/join'
    expect(after(link, 'Ho gaya')).toBeNull()
    expect(after(link, 'Done')).toBeNull()
    expect(after(link, 'Ok')).toBe('short')
  })

  it('reads a reply sent in two messages as one', () => {
    const chat = (word: string) =>
      closingKind([
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'https://example.com/join' },
        { role: 'assistant', content: 'Register from this' },
        { role: 'user', content: word },
      ])
    expect(chat('done')).toBeNull()
    expect(chat('ok')).toBe('short')
  })

  it('says nothing after our own short answer', () => {
    expect(after('Theek hai', 'Ok')).toBe('silent')
  })

  it('leaves everything else alone', () => {
    expect(after(TOLD, 'Ok', 'Payout')).toBeNull()
    expect(after(TOLD, 'ok kitna milega')).toBeNull()
    expect(after(TOLD, 'Not interested in trading')).toBeNull()
    expect(after(TOLD, '350')).toBeNull()
    expect(after(TOLD, '[Photo]')).toBeNull()
    expect(closingKind([{ role: 'user', content: '👍' }])).toBeNull()
  })
})
