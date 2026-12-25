import { describe, expect, it } from 'vitest'

import { neededPermissions } from './connect'
import { readEntry } from './events'
import { splitText, windowMark } from './send'

const at = 1_766_620_800_000

describe('readEntry', () => {
  it('reads a message with a photo, and our own answer to the same person', () => {
    const { messages } = readEntry('instagram', '4001', {
      messaging: [
        { sender: { id: '77' }, recipient: { id: '4001' }, timestamp: at, message: { mid: 'm1', text: 'Fees?', attachments: [{ type: 'image', payload: { url: 'https://x/a' } }] } },
        { sender: { id: '4001' }, recipient: { id: '77' }, timestamp: at, message: { mid: 'm2', text: 'Hi', is_echo: true } },
      ],
    })
    expect(messages).toMatchObject([
      { person: '77', ours: false, text: 'Fees?', files: [{ kind: 'image', url: 'https://x/a' }], at: new Date(at) },
      { person: '77', ours: true, text: 'Hi' },
    ])
  })

  it('reads a button tap, a story answer and a message taken back', () => {
    const { messages, deleted } = readEntry('messenger', '3001', {
      messaging: [
        { sender: { id: '7' }, postback: { mid: 'p1', title: 'Get started', referral: { ad_id: '901' } } },
        { sender: { id: '7' }, message: { mid: 'm3', text: 'Wow', reply_to: { story: { url: 'https://x/s' } } } },
        { sender: { id: '7' }, message: { mid: 'm1', is_deleted: true } },
        { sender: { id: '7' } },
      ],
    })
    expect(messages.map((m) => m.text)).toEqual(['Get started', 'Wow'])
    expect(messages[0].referral).toEqual({ ad_id: '901' })
    expect(messages[1].about).toEqual({ kind: 'story', url: 'https://x/s' })
    expect(deleted).toEqual(['m1'])
  })

  it('reads comments of both kinds, and leaves likes and edits alone', () => {
    const facebook = readEntry('messenger', '3001', {
      changes: [
        { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'P_1', parent_id: 'P', post_id: 'P', from: { id: '7', name: 'Ravi' }, message: 'Price?', created_time: at / 1000 } },
        { field: 'feed', value: { item: 'comment', verb: 'edited', comment_id: 'P_1', from: { id: '7' }, message: 'Price' } },
        { field: 'feed', value: { item: 'like', verb: 'add', from: { id: '7' } } },
        { field: 'leadgen', value: { leadgen_id: 91, form_id: 5 } },
        { field: 'leadgen', value: {} },
      ],
    })
    expect(facebook.comments).toMatchObject([{ person: '7', name: 'Ravi', text: 'Price?', at: new Date(at), postId: 'P', replyTo: null, about: { id: 'P_1', parent_id: null } }])
    expect(facebook.leads).toEqual([{ id: '91', formId: '5' }])

    const { comments } = readEntry('instagram', '4001', {
      time: at / 1000,
      changes: [{ field: 'comments', value: { id: 'c2', parent_id: 'c1', from: { id: '4001', username: 'us' }, text: 'Thanks', media: { id: 'M' } } }],
    })
    expect(comments).toMatchObject([{ person: null, ours: true, replyTo: 'c1', postId: 'M', at: new Date(at) }])
  })
})

describe('windowMark', () => {
  const ago = (hours: number) => new Date(at - hours * 3_600_000).toISOString()
  it('lets the bot answer for a day and a person for a week', () => {
    expect(windowMark(ago(23), false, at)).toEqual({ messaging_type: 'RESPONSE' })
    expect(windowMark(ago(25), true, at)).toEqual({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
    expect(() => windowMark(ago(25), false, at)).toThrow('7 days')
    expect(() => windowMark(ago(169), true, at)).toThrow('7 days')
    expect(() => windowMark(null, true, at)).toThrow('comments')
  })
})

describe('splitText', () => {
  it('keeps every word and stays under the limit', () => {
    const text = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ')
    const parts = splitText(text, 1000)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= 1000)).toBe(true)
    expect(parts.join(' ')).toBe(text)
    expect(splitText('x'.repeat(2500), 1000).map((p) => p.length)).toEqual([1000, 1000, 500])
    expect(splitText('', 1000)).toEqual([])
  })
})

describe('what was read', () => {
  it('knows Messenger by its time, Instagram by the event', () => {
    const { seen, messages } = readEntry('messenger', '3001', { messaging: [
      { sender: { id: '7' }, timestamp: at + 5, delivery: { watermark: at } },
      { sender: { id: '7' }, timestamp: at + 9, read: { mid: 'm1' } },
    ] })
    expect(messages).toEqual([])
    expect(seen).toEqual([
      { person: '7', status: 'delivered', until: new Date(at) },
      { person: '7', status: 'read', until: new Date(at + 9) },
    ])
  })
})

describe('neededPermissions', () => {
  it('asks for each part alone, and for Instagram only when there is one', () => {
    expect(neededPermissions('leads', true)).toEqual(['leads_retrieval', 'pages_manage_metadata'])
    expect(neededPermissions('messages', false)).toEqual(['pages_manage_metadata', 'pages_messaging'])
    expect(neededPermissions('comments', true)).toContain('instagram_manage_comments')
  })
})
