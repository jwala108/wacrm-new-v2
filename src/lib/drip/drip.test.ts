import { describe, expect, it, vi } from 'vitest'

import { MetaApiError } from '@/lib/whatsapp/meta-api'
import type { MessageTemplate } from '@/types'
import { namedDayToTime, type NamedDay } from './day'
import { emptyBlanks, fillBlanks, messageFor, templateProblem } from './message'
import { mayNameADay, readDayAnswer } from './read-day'
import { outcomeOf, writtenDate } from './runner'

vi.mock('@/lib/automations/meta-send', () => ({ engineSendTemplate: vi.fn() }))

const IST = { timezone: 'Asia/Kolkata', send_days: [1, 2, 3, 4, 5, 6] }
/** Wednesday 23 December 2026, 8:30 pm in India. */
const NOW = new Date('2026-12-23T15:00:00Z')
const at = (named: NamedDay, now = NOW) => {
  const time = namedDayToTime(named, IST, '11:00:00', now)
  return time && time.toLocaleString('sv-SE', { timeZone: IST.timezone }).slice(0, 16)
}

describe('the day a customer names', () => {
  it.each<[string, NamedDay, string | null]>([
    ['tomorrow', { kind: 'in', amount: 1, unit: 'day' }, '2026-12-24 11:00'],
    ['in a week', { kind: 'in', amount: 1, unit: 'week' }, '2026-12-30 11:00'],
    ['next month is the same date', { kind: 'in', amount: 1, unit: 'month' }, '2027-01-23 11:00'],
    ['in two months, across the year', { kind: 'in', amount: 2, unit: 'month' }, '2027-02-23 11:00'],
    ['a closed Sunday becomes Monday', { kind: 'weekday', weekday: 0 }, '2026-12-28 11:00'],
    ['Wednesday, said on a Wednesday', { kind: 'weekday', weekday: 3 }, '2026-12-30 11:00'],
    ['Friday at half past five', { kind: 'weekday', weekday: 5, time: '17:30' }, '2026-12-25 17:30'],
    ['5 February', { kind: 'date', day: 5, month: 2 }, '2027-02-05 11:00'],
    ['the 5th is next month', { kind: 'date', day: 5 }, '2027-01-05 11:00'],
    ['the 29th is this month', { kind: 'date', day: 29 }, '2026-12-29 11:00'],
    ['today at ten in the evening', { kind: 'in', amount: 0, unit: 'day', time: '22:00' }, '2026-12-23 22:00'],
    ['today, already past', { kind: 'in', amount: 0, unit: 'day', time: '10:00' }, null],
    ['today without a time', { kind: 'in', amount: 0, unit: 'day' }, null],
    ['in two hours', { kind: 'in', amount: 2, unit: 'hour' }, '2026-12-23 22:30'],
    ['in ten years', { kind: 'in', amount: 120, unit: 'month' }, null],
    ['nonsense', { kind: 'date', day: 45 }, null],
  ])('%s', (_name, named, want) => expect(at(named)).toBe(want))

  it('stays inside a shorter month', () => {
    expect(at({ kind: 'in', amount: 1, unit: 'month' }, new Date('2027-01-30T06:00:00Z'))).toBe('2027-03-01 11:00')
  })
})

describe('reading the answer of the AI', () => {
  const newest = [{ role: 'user' as const, content: 'Abhi nahi, agle hafte message karna' }]
  it('takes a day the customer really wrote', () => {
    const raw = '```json\n{"kind":"in","amount":1,"unit":"week","time":null,"quote":"agle hafte"}\n```'
    expect(readDayAnswer(raw, newest)).toMatchObject({ kind: 'day', quote: 'agle hafte', day: { amount: 1, unit: 'week' } })
  })
  it.each([
    '{"kind":"in","amount":1,"unit":"month","quote":"next month"}',
    '{"kind":"in","amount":1,"unit":"week"}',
    '{"kind":"none"}',
    'sorry',
  ])('ignores %s', (raw) => expect(readDayAnswer(raw, newest)).toEqual({ kind: 'none' }))

  it.each(['kal baat karte hain', 'Call me next week', '5 tarikh ko', 'अगले महीने', '다음 주에', 'amanhã', 'la próxima semana'])(
    'asks about "%s"',
    (text) => expect(mayNameADay(text)).toBe(true),
  )
  it.each(['ok', 'What is the price?', 'haan bhej do', 'call 9876543210'])('does not ask about "%s"', (text) =>
    expect(mayNameADay(text)).toBe(false),
  )
})

describe('filling a template', () => {
  const template = {
    name: 'nudge', language: 'en', status: 'APPROVED', body_text: 'Hi {{1}}, about {{2}}',
  } as MessageTemplate
  it('starts the first blank with the name and leaves the others to a person', () => {
    expect(messageFor(template).variables).toEqual({
      '1': { type: 'field', value: 'name' }, '2': { type: 'static', value: '' },
    })
    expect(emptyBlanks(template, messageFor(template))).toEqual(['2'])
  })

  it('fills the blanks that say they are the name, and only those', () => {
    const template = { name: 'x', language: 'en', body_text: 'On {{1}}, {{2}}!', blanks: { 1: 'date', 2: 'name' } } as unknown as MessageTemplate
    expect(messageFor(template).variables).toEqual({
      1: { type: 'static', value: '' },
      2: { type: 'field', value: 'name' },
    })
  })
  it('reports what is missing', () => {
    const message = {
      template: 'nudge', language: 'en',
      variables: { '1': { type: 'field', value: 'name' }, '2': { type: 'custom_field', value: 'f1' } },
    } as const
    const contact = { name: 'Asha', phone: '1' }
    expect(fillBlanks(template.body_text, message, { contact, customValues: new Map([['f1', 'loans']]) })).toEqual({
      params: ['Asha', 'loans'], missing: [],
    })
    expect(fillBlanks(template.body_text, message, { contact: { phone: '1' } }).missing).toEqual(['1', '2'])
    expect(emptyBlanks(template, { ...message, variables: { '1': { type: 'static', value: ' ' } } })).toEqual(['1', '2'])
  })
  it('refuses templates that need more than the text', () => {
    expect(templateProblem(template)).toBeNull()
    expect(templateProblem({ ...template, status: 'PAUSED' })).toBe('not_approved')
    expect(templateProblem({ ...template, header_type: 'image' })).toBe('needs_media')
    expect(templateProblem({ ...template, header_type: 'text', header_content: 'Hi {{1}}' })).toBe('needs_header_text')
    expect(
      templateProblem({ ...template, buttons: [{ type: 'URL', text: 'Open', url: 'https://x.test/{{1}}' }] } as MessageTemplate),
    ).toBe('needs_button_value')
  })
  it('writes the date in the language of the template', () => {
    expect(writtenDate('2026-12-30T05:30:00Z', 'en_US', 'Asia/Kolkata')).toBe('December 30')
    expect(writtenDate('2026-12-30T05:30:00Z', '???', 'Asia/Kolkata')).toBe('December 30')
  })
})

describe('what an error means', () => {
  const meta = (code: number | null, httpStatus = 400) => new MetaApiError('x', { code, httpStatus })
  it.each<[string, unknown, string]>([
    ['cannot receive it', meta(131026), 'failed'],
    ['enough marketing', meta(131049), 'failed'],
    ['token expired', meta(190, 401), 'blocked'],
    ['template paused', meta(132015), 'blocked'],
    ['anything else', meta(131000, 500), 'refused'],
    ['a broken gateway', meta(null, 502), 'uncertain'],
    ['a lost connection', new TypeError('fetch failed'), 'uncertain'],
    ['WhatsApp not connected', new Error('not configured'), 'blocked'],
  ])('%s', (_name, err, want) => expect(outcomeOf(err)).toBe(want))
})
