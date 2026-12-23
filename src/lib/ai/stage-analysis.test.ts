import { describe, expect, it } from 'vitest'
import { isRealQuote, parseJsonObject, readAnalysis } from './stage-analysis'
import type { StageWithRule } from './stage-rules'
import type { ChatMessage } from './types'

const CHAT: ChatMessage[] = [
  { role: 'user', content: 'Hi, solar lagwana hai ghar pe' },
  { role: 'assistant', content: 'Kya chhat aapki apni hai?' },
  { role: 'user', content: 'Haan, apna ghar hai!' },
]
const STAGES = [
  { id: 'st-1', name: 'Qualified', rule: 'Wants solar and owns the roof' },
  { id: 'st-2', name: 'Lost', rule: 'Says no' },
] as StageWithRule[]

const answer = (conditions: object[], best: string | null = 'S1') =>
  JSON.stringify({
    came_for: 'Solar',
    wants: 'A visit',
    stages: [{ id: 'S1', conditions }],
    best,
  })
const wants = { text: 'Wants solar', met: true, quote: 'solar lagwana hai' }
const owns = { text: 'Owns the roof', met: true, quote: 'apna ghar hai' }

describe('isRealQuote', () => {
  it('ignores case, punctuation and spacing', () => {
    expect(isRealQuote('haan apna  GHAR hai', CHAT)).toBe(true)
  })
  it('refuses the words of the business, invented words and parts of words', () => {
    expect(isRealQuote('chhat aapki apni hai', CHAT)).toBe(false)
    expect(isRealQuote('budget 2 lakh', CHAT)).toBe(false)
    expect(isRealQuote('lar lagwana', CHAT)).toBe(false)
    expect(isRealQuote('?!', CHAT)).toBe(false)
  })
  it('works for Hindi script', () => {
    expect(isRealQuote('मुझे चाहिए', [{ role: 'user', content: 'हाँ, मुझे चाहिए।' }])).toBe(true)
  })
})

describe('parseJsonObject', () => {
  it('reads fenced JSON and gives null for anything else', () => {
    expect(parseJsonObject('```json\n{"met": true}\n```')).toEqual({
      met: true,
    })
    expect(parseJsonObject('no idea')).toBeNull()
    expect(parseJsonObject('{"met": tru')).toBeNull()
  })
})

describe('readAnalysis', () => {
  it('decides when every condition is met in the words of the customer', () => {
    const out = readAnalysis(answer([wants, owns]), STAGES, CHAT)
    expect(out.decision).toEqual({
      stageId: 'st-1',
      quotes: ['solar lagwana hai', 'apna ghar hai'],
    })
    expect(out.cameFor).toBe('Solar')
  })

  it('does not decide on an invented quote', () => {
    const out = readAnalysis(
      answer([wants, { ...owns, quote: 'I own three houses' }]),
      STAGES,
      CHAT
    )
    expect(out.decision).toBeNull()
    expect(out.checks[0].conditions[1]).toMatchObject({
      met: false,
      quote: null,
    })
  })

  it('does not decide when a condition is open or has no proof', () => {
    expect(readAnalysis(answer([wants, { ...owns, met: false }]), STAGES, CHAT).decision).toBeNull()
    expect(readAnalysis(answer([wants, { ...owns, quote: '' }]), STAGES, CHAT).decision).toBeNull()
  })

  it('accepts something the customer did not say next to real proof, never alone', () => {
    const absent = {
      text: 'Did not ask for a loan',
      met: true,
      quote: '',
      absence: true,
    }
    expect(readAnalysis(answer([wants, absent]), STAGES, CHAT).decision?.stageId).toBe('st-1')
    expect(readAnalysis(answer([absent]), STAGES, CHAT).decision).toBeNull()
  })

  it('does not decide on a stage that is not in the list or when the model is unsure', () => {
    expect(readAnalysis(answer([wants, owns], 'S9'), STAGES, CHAT).decision).toBeNull()
    expect(readAnalysis(answer([wants, owns], null), STAGES, CHAT).decision).toBeNull()
    expect(readAnalysis('sorry', STAGES, CHAT).decision).toBeNull()
  })
})
