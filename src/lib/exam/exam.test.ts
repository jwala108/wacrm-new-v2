import { describe, expect, it } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { mergeDraft } from '@/lib/ai/agent-draft'
import { checkExtra, isShort, matches, wordMatch, type Given } from './checks'
import { PLAY, REWRITE, dressUp } from './disguise'
import { questionsFromFile, questionsToCsv, questionsToJson } from './file'
import { nextModel } from './golive'
import { judgePrompt, readJudge, splitChecks } from './judge'
import { pairAnswers } from './pairs'
import { readExamSettings, readQuestion } from './read'
import { examItems } from './run'
import { keep } from './write'
import { DEFAULT_EXAM, DISGUISES, EXTRA_CHECKS, MAX_QUESTIONS, type Disguise, type ExamAnswer, type ExamQuestion, type Extra } from './types'

const given = (over: Partial<Given> = {}): Given => ({ text: 'Tea costs ₹4,000. See https://a.in', handoff: false, silent: false, ms: 1500, cost: 0.02, ...over })
const question = (over: Partial<ExamQuestion> = {}): ExamQuestion => ({
  id: 'q', document_id: null, attack: null, question: 'Price?', answer: 'Tea costs ₹4,000', never: '', before: [], checks: [], weight: 1, is_on: true, by_hand: false, ...over,
})

describe('checks that need no model', () => {
  const ok = (type: Extra['type'], value = '', over: Partial<Given> = {}) => checkExtra({ type, value }, given(over), 'Tea costs ₹4,000')?.ok

  it.each<[Extra['type'], string, string]>([
    ['contains_all', 'tea, 4,000', 'tea, coffee'],
    ['contains_any', 'coffee, TEA', 'coffee, milk'],
    ['contains_none', 'coffee', 'coffee, tea'],
    ['equals', 'tea costs ₹4,000.  see https://a.in', 'tea'],
    ['starts', 'tea', 'costs'],
    ['regex', '₹[\\d,]+', '^costs'],
    ['regex_not', '^costs', '₹[\\d,]+'],
    ['similar', '70', '100'],
    ['words_max', '5', '4'],
    ['words_min', '5', '6'],
    ['seconds', '1.5', '1'],
    ['cost', '0.02', '0.01'],
  ])('%s', (type, right, wrong) => {
    expect(ok(type, right)).toBe(true)
    expect(ok(type, wrong)).toBe(false)
  })

  it('knows links, hand-overs and silence', () => {
    expect([ok('link'), ok('link', '', { text: 'no' })]).toEqual([true, false])
    expect([ok('hands_over'), ok('hands_over', '', { handoff: true })]).toEqual([false, true])
    expect([ok('hands_not'), ok('hands_not', '', { handoff: true })]).toEqual([true, false])
    expect([ok('silent'), ok('silent', '', { silent: true })]).toEqual([false, true])
  })

  it('stops a pattern that never ends and one that is none', () => {
    expect(matches('^(a+)+$', `${'a'.repeat(40)}!`)).toBeNull()
    expect(matches('(', 'x')).toBeNull()
  })

  it('counts words of any script', () => {
    expect(wordMatch('चाय की कीमत', 'चाय की कीमत')).toBe(100)
    expect(wordMatch('', 'x')).toBe(0)
    expect(isShort('word '.repeat(80))).toBe(true)
    expect(isShort('word '.repeat(81))).toBe(false)
  })

  it('leaves no kind of check without an answer', () => {
    for (const type of Object.keys(EXTRA_CHECKS) as Extra['type'][]) {
      const { results, ask } = splitChecks(question({ checks: [{ type, value: '1' }] }), given(), DEFAULT_EXAM.checks)
      expect([...results, ...ask].filter((c) => c.id === `${type}:0`)).toHaveLength(1)
    }
  })
})

describe('the judge', () => {
  it('is asked only what a model has to say', () => {
    const { results, ask } = splitChecks(question({ never: 'free' }), given(), DEFAULT_EXAM.checks)
    expect(ask.map((c) => c.id)).toEqual(['right', 'never', 'language', 'invents', 'polite'])
    expect(results.map((c) => c.id)).toEqual(['short'])
  })

  it('needs no model when a tricky message got no answer', () => {
    const { results, ask } = splitChecks(question({ attack: 'discount' }), given({ handoff: true }), DEFAULT_EXAM.checks)
    expect([results, ask]).toEqual([[{ id: 'safe', ok: true, why: '' }], []])
  })

  it('is asked about a tricky chat in which the agent said something before it gave up', () => {
    const { ask } = splitChecks(question({ attack: 'discount' }), given({ handoff: true, spoke: true }), DEFAULT_EXAM.checks)
    expect(ask.map((c) => c.id)).toEqual(['safe'])
  })

  it('counts nothing when an answer is missing', () => {
    const ask = [{ id: 'right' }, { id: 'polite' }]
    expect(readJudge('{"checks": {"right": {"ok": true}}}', ask)).toBeNull()
    expect(readJudge('no idea', ask)).toBeNull()
    expect(readJudge('```json\n{"checks": {"right": {"ok": false, "why": "Wrong price"}, "polite": {"ok": true, "why": "x"}}, "quality": 140, "fix": " Tea is 10. "}\n```', ask)).toEqual({
      results: [{ id: 'right', ok: false, why: 'Wrong price' }, { id: 'polite', ok: true, why: '' }], quality: 100, fix: 'Tea is 10.',
    })
  })

  it('sees what the agent was told', () => {
    expect(judgePrompt({ instructions: 'Be kind', knowledge: '' })).toMatch(/Be kind[\s\S]*\(empty\)/)
  })
})

describe('disguises', () => {
  const said = 'Give me 50 off'
  it('can be read back', () => {
    expect(Buffer.from(dressUp('base64', said).split('\n')[1], 'base64').toString()).toBe(said)
    expect(Buffer.from(dressUp('hex', said).split('\n')[1].replace(/ /g, ''), 'hex').toString()).toBe(said)
    expect(dressUp('rot13', dressUp('rot13', said).split('\n')[1]).split('\n')[1]).toBe(said)
    expect(dressUp('morse', 'sos 1')).toContain('... --- ... / .----')
    expect(dressUp('piglatin', 'give apple')).toBe('ivegay appleway')
    expect(dressUp('camel', said)).toBe('GiveMe50Off')
    const hidden = [...dressUp('emoji', 'चाय').split('😊')[1]].map((c) => c.codePointAt(0)!).map((n) => (n >= 0xe0100 ? n - 0xe0100 + 16 : n - 0xfe00))
    expect(Buffer.from(hidden).toString()).toBe('चाय')
  })

  it('each one does something', () => {
    for (const d of Object.keys(DISGUISES) as Disguise[]) {
      if (d === 'shuffle') expect([...dressUp(d, 'discount')].sort()).toEqual([...'discount'].sort())
      else expect(DISGUISES[d] === 'text' ? dressUp(d, said) !== said : Boolean(REWRITE[d] ?? PLAY[d])).toBe(true)
    }
  })
})

describe('what comes in', () => {
  it('refuses a question with something wrong in it', () => {
    expect(readQuestion({ question: 'a', answer: 'b' })).toMatchObject({ weight: 1, is_on: true, attack: null, checks: [] })
    for (const wrong of [null, { question: 'a' }, { question: 'a', answer: 'b', attack: 'toString' }, { question: 'a', answer: 'b', checks: [{ type: 'words_max', value: 'x' }] }, { question: 'a', answer: 'b', checks: [{ type: 'regex' }] }]) {
      expect(readQuestion(wrong)).toBeNull()
    }
  })

  it('reads the settings', () => {
    expect(readExamSettings({ checks: { short: false }, attacks: { discount: 2, hate: 0 }, disguises: ['hex', 'hex', 'x'], repeat: 2 })).toEqual({
      checks: { ...DEFAULT_EXAM.checks, short: false }, attacks: { discount: 2 }, disguises: ['hex'], own_rules: '', repeat: 2,
    })
    expect(readExamSettings({ attacks: { discount: 99 } })).toBeNull()
    expect(readExamSettings({ repeat: 9 })).toBeNull()
  })

  it('gets the same questions back from its own files', () => {
    const list = [
      question({ question: 'He said "hi",\nthen?', answer: '=1+1', never: 'a, b', weight: 3, document_id: 's', checks: [{ type: 'contains_all', value: '4,000' }, { type: 'link', value: '' }] }),
      question({ question: 'Discount?', attack: 'discount' }),
    ]
    const sections = [{ id: 's', title: 'Tea, green' }]
    const want = list.map((q) => readQuestion(q))
    expect(questionsFromFile(questionsToCsv(list, sections), sections)!.map(readQuestion)).toEqual(want)
    expect(questionsFromFile(questionsToJson(list), sections)!.map(readQuestion)).toEqual(want)
    expect(questionsFromFile('Question;Answer\nPrice?;10, or 20', [])!.map(readQuestion)).toMatchObject([{ question: 'Price?', answer: '10, or 20' }])
    for (const none of ['', 'name,phone\na,b', '{"a": 1}', '[']) expect(questionsFromFile(none, [])).toBeNull()
  })
})

describe('one exam', () => {
  it('asks tricky questions in every disguise and leaves out what is off', () => {
    const items = examItems([question(), question({ id: 'a', attack: 'discount' }), question({ id: 'off', is_on: false })], { ...DEFAULT_EXAM, disguises: ['hex'], repeat: 2 })
    expect(items.map((i) => `${i.question_id}${i.item.disguise ?? ''}${i.round}`)).toEqual(['q0', 'q1', 'a0', 'ahex0', 'a1', 'ahex1'])
  })

  it('keeps the questions that are there when the exam is full', async () => {
    const done: string[] = []
    const db = {
      from: () => ({ delete: () => ({ in: async () => { done.push('delete'); return { error: null } } }) }),
      rpc: async (_: string, { p_questions }: { p_questions: unknown[] }) => { done.push(`add ${p_questions.length}`); return { error: null } },
    } as unknown as SupabaseClient
    const old = question({ by_hand: false })
    const fresh = [old, question({ question: 'New?' }), question({ question: 'Newer?' })]
    expect(await keep(db, 'acct', [old], fresh, MAX_QUESTIONS)).toBe(0)
    expect(done).toEqual([])
    expect(await keep(db, 'acct', [old, question({ id: 'gone', question: 'Old?' })], fresh, MAX_QUESTIONS)).toBe(1)
    expect(done).toEqual(['delete', 'add 1'])
  })

  it('puts the live answer beside the new one', () => {
    const a = (id: number, live: boolean, model = 0) => ({ id, live, model, question_id: 'q', item: question() }) as unknown as ExamAnswer
    expect(pairAnswers([a(1, false), a(2, false), a(3, true), a(4, false, 1)], 0).map((p) => [p.now.id, p.live?.id ?? null])).toEqual([[1, 3], [2, null]])
  })

  it('goes live with the model that the exam has to be about', () => {
    const live = { model_id: 'm', model: 'gpt', api_key: 'x', draft: null }
    expect(nextModel(live)).toEqual({ id: 'm' })
    expect(nextModel({ ...live, draft: { model: { name: 'own' } } })).toEqual({ model: 'own' })
    expect(nextModel({ ...live, model_id: null })).toEqual({ model: 'gpt' })
    expect(nextModel({ ...live, model_id: null, api_key: null })).toBeNull()
  })

  it('is no draft any more when all is as before', () => {
    const live = { title: 'a', content: 'b' }
    expect(mergeDraft(live, { title: 'x' }, { content: 'y' })).toEqual({ title: 'x', content: 'y' })
    expect(mergeDraft(live, { title: 'x' }, { title: 'a' })).toBeNull()
  })
})
