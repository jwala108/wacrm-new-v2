import { describe, expect, it } from 'vitest'

import type { ProviderConfig } from '@/lib/ai/types'
import { hidePerson } from './hide'
import { judgeMessage, nextUp, readCustomer, readVerdict } from './judge'
import { estimate } from './run'
import { change, PARTS, runScore, scoreOf, type Finding, type LabMessage } from './types'
import { readCustomerInput } from './write'

const user = (content: string, end?: LabMessage['end']): LabMessage => ({ role: 'user', content, ...(end && { end }) })
const agent = (content: string, end?: LabMessage['end']): LabMessage => ({ role: 'assistant', content, ...(end && { end }) })
const finding = (over: Partial<Finding> = {}): Finding => ({ kind: 'wrong', line: 1, quote: '', why: '', fix: '', right: '', question: '', section_id: null, lost: 0, ...over })
const parts = { right: 90, forward: 80, manner: 100, handover: 100 }

describe('the score', () => {
  it('counts 40, 30, 20 and 10', () => {
    expect(Object.values(PARTS).reduce((a, b) => a + b, 0)).toBe(100)
    expect(scoreOf(parts, []).score).toBe(90)
  })
  it('never goes over 50 with a lie, until a person says that it is none', () => {
    const lie = finding({ kind: 'made_up', lost: 10 })
    expect(scoreOf(parts, [lie]).score).toBe(50)
    expect(scoreOf({ right: 0, forward: 0, manner: 50, handover: 0 }, [lie]).score).toBe(10)
    expect(scoreOf(parts, [{ ...lie, state: 'added' }]).score).toBe(50)
    expect(scoreOf(parts, [{ ...lie, state: 'dismissed' }])).toEqual({ parts: { ...parts, right: 100 }, score: 94 })
  })
  it('compares only customers that are in both runs', () => {
    const run = (scores: Record<string, number>) => ({ scores: Object.entries(scores).map(([customer_id, score]) => ({ customer_id, score })) })
    expect(change(run({ a: 80, b: 60, c: 0 }), run({ a: 70, b: 61, d: 100 }))).toBe(5)
    expect(change(run({ a: 80 }), run({ b: 1 }))).toBeNull()
    expect(change(run({ a: 80 }), undefined)).toBeNull()
    expect(runScore(run({ a: 80, b: 79 }))).toBe(79)
    expect(runScore(run({}))).toBeNull()
  })
})

describe('a chat', () => {
  it('goes back and forth until somebody has nothing more to say', () => {
    expect(nextUp([])).toBe('customer')
    expect(nextUp([user('hi')])).toBe('agent')
    expect(nextUp([user('hi'), agent('hello')])).toBe('customer')
    expect(nextUp([user('hi'), agent('Our team writes', 'handoff')])).toBe('judge')
    expect(nextUp([user('ok'), agent('', 'silent')])).toBe('judge')
    // The last word of the customer still gets its answer.
    expect(nextUp([user('thanks', 'done')])).toBe('agent')
    expect(nextUp([user('thanks', 'done'), agent('Welcome')])).toBe('judge')
  })
  it('has 3 to 5 messages of the customer', () => {
    expect(readCustomer('"Bye" [END]', 2)).toEqual({ role: 'user', content: 'Bye' })
    expect(readCustomer('"Bye"', 2)).toEqual({ role: 'user', content: 'Bye' })
    expect(readCustomer('Bye [END]', 3)).toEqual({ role: 'user', content: 'Bye', end: 'done' })
    expect(readCustomer('And the price?', 5)?.end).toBe('done')
    expect(readCustomer(' [END] ', 4)).toBeNull()
  })
})

describe('the judge', () => {
  const chat = [user('EMI?'), agent('Haan, 12 easy EMI mein ho jayega.'), user('ok'), agent('Kal aa jaiye.')]
  const said = (mistakes: unknown, over = {}) => JSON.stringify({ right: 40, forward: 120, manner: '80', handover: 100, summary: ' Fine. ', mistakes, ...over })

  it('has to give all four marks', () => {
    expect(readVerdict(said([]), chat, [])).toEqual({ parts: { right: 40, forward: 100, manner: 80, handover: 100 }, findings: [], summary: 'Fine.' })
    expect(readVerdict(said([], { manner: null }), chat, [])).toBeNull()
    expect(readVerdict(said([], { right: 'good' }), chat, [])).toBeNull()
    expect(readVerdict('Sorry', chat, [])).toBeNull()
  })
  it('has to point at a line of the agent', () => {
    const lines = (m: object) => readVerdict(said([{ kind: 'made_up', why: 'x', lost: 30, ...m }]), chat, [])!.findings.map((f) => f.line)
    expect(lines({ line: 2, quote: '12 easy EMI' })).toEqual([1])
    // The number is wrong, the words are there.
    expect(lines({ line: 1, quote: '12 easy emi' })).toEqual([1])
    expect(lines({ line: 4, quote: 'other words' })).toEqual([3])
    expect(lines({ line: 1, quote: 'ok' })).toEqual([])
    expect(lines({ line: 9 })).toEqual([])
  })
  it('shows no words that the agent never wrote', () => {
    expect(readVerdict(said([{ kind: 'wrong', line: 4, quote: 'other words' }]), chat, [])!.findings[0].quote).toBe('')
  })
  it('knows the section, and gives no fix for what nobody wrote down', () => {
    const [f] = readVerdict(said([{ kind: 'missing', line: 2, fix: 'Say yes', right: 'Yes', lost: 50, section: 'braces', question: 'EMI?' }, { kind: 'toString', line: 2 }]), chat, [{ id: 's', title: 'Braces' }, { id: 'b', title: '' }])!.findings
    expect(f).toMatchObject({ kind: 'missing', fix: '', right: '', lost: 0, section_id: 's', question: 'EMI?' })
  })
  it('sees who got the chat', () => {
    expect(judgeMessage({ kind: null, name: 'x', about: 'You', good_end: '', lines: [] }, [user('hi'), agent('Our team writes', 'handoff')], 'Our team writes')).toContain('2. AGENT: [passed the chat to the team, who will answer] Our team writes')
  })
})

describe('a real chat as a test customer', () => {
  it('has no name, number, mail or link in it', () => {
    expect(hidePerson('Main Ravi Kumar, call +91 98765 43210 or ravi.k@mail.com, www.ravi.in', 'Ravi Kumar')).toBe('Main …, call … or …')
    expect(hidePerson('रवि बोल रहा हूँ ९८७६५४३२१०', 'रवि')).toBe('… बोल रहा हूँ …')
  })
  it('keeps prices and other words', () => {
    expect(hidePerson('Ravinder paid ₹1,00,000 for 2 om statues in 2026', 'Ravi Om')).toBe('Ravinder paid ₹1,00,000 for 2 om statues in 2026')
    expect(hidePerson('hi', null)).toBe('hi')
  })
})

it('reads a customer from outside', () => {
  expect(readCustomerInput({ name: ' A ', about: 'You', lines: ['a', 3, ' ', ...Array(20).fill('b')] })).toEqual({ name: 'A', about: 'You', good_end: '', lines: ['a', ...Array(7).fill('b')] })
  for (const wrong of [null, 'x', {}, { name: 'A' }, { name: ' ', about: 'b' }]) expect(readCustomerInput(wrong)).toBeNull()
})

it('tells what is on the bill apart from what the own key costs', () => {
  const sold = (read: number) => ({ provider: 'openai', model: 'm', sold: { id: 'm', name: 'm', agencyId: null, billed: true, price: { read, wrote: read }, cost: { read: 0, wrote: 0 } } }) as unknown as ProviderConfig
  const text = { instructions: 'x'.repeat(4_000), knowledge: '', search: false, hash: '' }
  const judge = (6 * (5 * 980 + 2_800 + 900) * 200) / 1e6
  const both = estimate(text, 6, sold(100), sold(200))
  expect(both.bill).toBeCloseTo((6 * 5 * (2_800 + 300 + 250) * 100) / 1e6 + judge)
  expect(both.own).toBe(0)
  const own = estimate(text, 6, { provider: 'openai', model: 'nobody-knows' } as ProviderConfig, sold(200))
  expect(own.bill).toBeCloseTo(judge)
  expect(own.own).toBeNull()
  const agency = sold(100)
  agency.sold!.billed = false
  expect(estimate(text, 6, agency, sold(200)).bill).toBeCloseTo(judge)
})
