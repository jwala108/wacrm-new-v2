import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ text: vi.fn(), buttons: vi.fn(), template: vi.fn(), write: vi.fn() }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.text, engineSendInteractiveButtons: h.buttons }))
vi.mock('@/lib/drip/runner', async (original) => ({ ...(await original<object>()), sendDripMessage: h.template }))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendTemplate: vi.fn() }))
vi.mock('./write', () => ({ writeFirstReply: h.write }))

import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { planFirstReply } from './plan'
import { sendFirstReply, type DueFirstReply } from './runner'
import { withName } from './types'

const at = (day: number, clock: string) => {
  const [hour, minute] = clock.split(':').map(Number)
  return day * 1440 + hour * 60 + minute
}
const usual = { wait: 240, days: [1, 2, 3, 4, 5, 6], from: 600, to: 1140 }

describe('planFirstReply', () => {
  it.each([
    ['fits the same day', usual, at(1, '12:00'), at(1, '16:00')],
    ['after closing: the next morning', usual, at(1, '17:00'), at(2, '10:00')],
    ['written at night', usual, at(1, '23:00'), at(2, '10:00')],
    ['tomorrow is closed: before today closes', usual, at(6, '17:00'), at(6, '18:30')],
    ['too late for that: not at all', usual, at(6, '18:30'), null],
    ['23 hours still fit', { ...usual, wait: 1380 }, at(1, '12:00'), at(2, '11:00')],
    ['no open day near', { ...usual, days: [6] }, at(1, '12:00'), null],
  ])('%s', (_name, timing, last, want) => expect(planFirstReply(timing, last)).toBe(want))
})

it('writes the name, or leaves it out neatly', () => {
  expect(withName('Hi {name}, kaise ho?', ' A$&B ')).toBe('Hi A$&B, kaise ho?')
  expect(withName('Hi {name}, kaise ho?', null)).toBe('Hi, kaise ho?')
  expect(withName('{name}, kaise ho?', '')).toBe('kaise ho?')
})

describe('sendFirstReply', () => {
  const due: DueFirstReply = {
    send_id: 's', account_id: 'a', contact_id: 'c', conversation_id: 'v', user_id: 'u',
    last_inbound_at: '2026-12-28T06:30:00+00:00', kind: 'text', body: 'Hi {name}', buttons: [], hint: '', template: null,
  }
  let lastInbound = due.last_inbound_at
  const db = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: table === 'contacts' ? { name: 'Rahul' } : { last_inbound_at: lastInbound }, error: null }),
      }
      return query
    },
  } as never

  beforeEach(() => {
    vi.clearAllMocks()
    // The same moment, written in another way.
    lastInbound = '2026-12-28T06:30:00.000Z'
    h.text.mockImplementation(async (args) => args.onAccepted('w1'))
    h.buttons.mockImplementation(async (args) => args.onAccepted('w2'))
  })

  it('sends plain text, or buttons when there are any', async () => {
    expect(await sendFirstReply(db, due)).toMatchObject({ outcome: 'sent', wamid: 'w1' })
    expect(h.text.mock.calls[0][0]).toMatchObject({ text: 'Hi Rahul', aiGenerated: false })
    expect(await sendFirstReply(db, { ...due, buttons: ['Yes', 'No'] })).toMatchObject({ outcome: 'sent', wamid: 'w2' })
    expect(h.buttons.mock.calls[0][0].buttons).toEqual([{ id: 'first_reply_1', title: 'Yes' }, { id: 'first_reply_2', title: 'No' }])
  })

  it('sends nothing when the customer was faster', async () => {
    lastInbound = '2026-12-28T06:31:00Z'
    expect((await sendFirstReply(db, due)).outcome).toBe('wrote_again')
    expect(h.text).not.toHaveBeenCalled()
  })

  it('sends what the AI wrote, and nothing when it had nothing to say', async () => {
    h.write.mockResolvedValueOnce('Bhai link mila?').mockResolvedValueOnce(null)
    await sendFirstReply(db, { ...due, kind: 'ai' })
    expect(h.text.mock.calls[0][0]).toMatchObject({ text: 'Bhai link mila?', aiGenerated: true })
    expect((await sendFirstReply(db, { ...due, kind: 'ai' })).outcome).toBe('failed')
    expect(h.text).toHaveBeenCalledTimes(1)
  })

  it('counts a message WhatsApp took as sent, also when saving it failed', async () => {
    h.text.mockImplementation(async (args) => {
      args.onAccepted('w3')
      throw new Error('insert failed')
    })
    expect(await sendFirstReply(db, due)).toMatchObject({ outcome: 'sent', wamid: 'w3' })
  })

  it('tells a fault of the account from one of the person', async () => {
    h.text.mockRejectedValueOnce(new Error('WhatsApp is not connected'))
    expect((await sendFirstReply(db, due)).outcome).toBe('blocked')
    h.text.mockRejectedValueOnce(new MetaApiError('no', { code: 131026, httpStatus: 400 } as never))
    expect((await sendFirstReply(db, due)).outcome).not.toBe('sent')
  })

  it('hands a template to the drip sender', async () => {
    h.template.mockResolvedValue({ outcome: 'sent', wamid: 'w4', error: null })
    const template = { template: 'nudge', language: 'en', variables: {} }
    expect(await sendFirstReply(db, { ...due, kind: 'template', template })).toMatchObject({ outcome: 'sent' })
    expect(h.template.mock.calls[0][1]).toMatchObject({ message: template, contact_id: 'c' })
  })
})
