import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES, DEFAULT_SETTINGS, readRules, readSettings, scoreChat, type TimedMessage } from './lead-score'

const say = (...lines: string[]): TimedMessage[] =>
  lines.map((content, i) => ({ role: 'user', content, at: new Date(i * 60_000).toISOString() }))
const answer = (...met: [string, string][]) => JSON.stringify({ true: met.map(([id, quote]) => ({ id, quote })) })

describe('scoreChat', () => {
  it('counts only the furthest step to the goal and adds the rest', () => {
    const chat = say('How do I join?', 'What is the fee', 'ok start from Monday')
    const raw = answer(['goal_how', 'How do I join'], ['goal_yes', 'start from Monday'], ['price', 'What is the fee'])
    expect(scoreChat(raw, DEFAULT_RULES, chat)).toMatchObject({ points: 30 + 10 + 5 })
  })

  it('drops what the customer never wrote', () => {
    expect(scoreChat(answer(['price', 'how much']), DEFAULT_RULES, say('Hi'))).toEqual({ points: null, reasons: [] })
  })

  it('is 0 for someone who is no lead', () => {
    const chat = say('What is the fee', 'I am looking for a job')
    const raw = answer(['price', 'What is the fee'], ['not_a_lead', 'looking for a job'])
    expect(scoreChat(raw, DEFAULT_RULES, chat)).toMatchObject({ points: 0, reasons: [{ id: 'not_a_lead' }] })
  })

  it('stays between 0 and 100, and refuses an unusable answer', () => {
    const own = [{ id: 'own1', group: 'own' as const, text: 'x', points: 90 }, ...DEFAULT_RULES]
    const chat = say('fee ok', 'later')
    expect(scoreChat(answer(['own1', 'ok'], ['price', 'fee'], ['trust', 'fee']), own, chat)?.points).toBe(100)
    expect(scoreChat(answer(['not_now', 'later']), own, chat)?.points).toBe(0)
    expect(scoreChat('Sorry', own, chat)).toBeNull()
  })

  it('sees that a customer came back the next day', () => {
    const chat = say('Hi', 'Hello')
    chat[1].at = new Date(25 * 3_600_000).toISOString()
    expect(scoreChat(answer(), DEFAULT_RULES, chat)?.reasons.map((r) => r.id)).toEqual(['back'])
  })
})

describe('settings from a request', () => {
  it('takes good ones and refuses the rest', () => {
    expect(readSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
    expect(readSettings({ ...DEFAULT_SETTINGS, warm: 80 })).toBeNull()
    expect(readRules([...DEFAULT_RULES])).toEqual(DEFAULT_RULES)
    expect(readRules([{ id: 'own1', text: '', points: 5 }])).toBeNull()
    expect(readRules([{ id: 'price', points: 500 }])).toBeNull()
  })
})
