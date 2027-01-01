import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ retrieve: vi.fn(), ingest: vi.fn() }))
vi.mock('./knowledge', () => ({
  retrieveKnowledge: h.retrieve,
  ingestDocument: h.ingest,
}))

import {
  buildKnowledgeBlock,
  formatKnowledge,
  loadKnowledgeSections,
  sectionForQuestion,
  sectionSearchText,
  type KnowledgeSection,
} from './sections'

const q = (question: string, answer: string | null) => ({
  id: question,
  question,
  answer,
  asked_count: 1,
})
const section = (title: string, over: Partial<KnowledgeSection> = {}): KnowledgeSection => ({
  id: title,
  kind: 'service',
  title,
  content: `${title} text`,
  is_active: true,
  questions: [],
  ...over,
})
const business = section('About the business', {
  kind: 'business',
  content: 'Open 10 to 7',
})

describe('formatKnowledge', () => {
  it('includes text and answers, and only names a switched-off service', () => {
    const text = formatKnowledge([
      business,
      section('Solar', {
        questions: [q('Visit charge?', 'Free'), q('EMI?', null)],
      }),
      section('Repairs', { is_active: false, content: 'secret price' }),
    ])
    expect(text).toContain('Open 10 to 7')
    expect(text).toContain('Q: Visit charge?\nA: Free')
    expect(text).toContain('Waiting for an answer from the team:\n- EMI?')
    expect(text).toContain(
      'Not offered right now. Do not talk about, recommend or give details of: Repairs'
    )
    expect(text).not.toContain('secret price')
  })
})

describe('buildKnowledgeBlock', () => {
  const dbWith = (rows: KnowledgeSection[]) => {
    const chain = {
      from: () => chain,
      select: () => chain,
      eq: () => chain,
      order: () => Promise.resolve({ data: rows, error: null }),
    }
    return chain as unknown as SupabaseClient
  }
  beforeEach(() => vi.clearAllMocks())

  it('gives a small knowledge base whole, business first, without searching', async () => {
    const out = await buildKnowledgeBlock(
      dbWith([section('Solar'), business]),
      'a',
      { embeddingsApiKey: null },
      'x'
    )
    expect(out.text.indexOf('Open 10 to 7')).toBeLessThan(out.text.indexOf('Solar text'))
    expect(h.retrieve).not.toHaveBeenCalled()
  })

  it('searches a large one, and keeps the business text and every service name', async () => {
    h.retrieve.mockResolvedValue(['Solar\nmatching part'])
    const big = section('Solar', { content: 'y'.repeat(30_000) })
    const out = await buildKnowledgeBlock(
      dbWith([business, big]),
      'a',
      { embeddingsApiKey: null },
      'price'
    )
    expect(out.text).toContain('Open 10 to 7')
    expect(out.text).toContain('## Solar')
    expect(out.text).toContain('matching part')
    expect(out.text.length).toBeLessThan(2_000)
  })

  it('never throws when the database does', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      from: () => {
        throw new Error('down')
      },
    } as unknown as SupabaseClient
    expect(await buildKnowledgeBlock(broken, 'a', { embeddingsApiKey: null }, 'x')).toEqual({
      text: '',
      sections: [],
      shop: { store: null, items: [] },
    })
    error.mockRestore()
  })
})

describe('questions', () => {
  it('searches only answered ones', () => {
    expect(sectionSearchText(section('S', { questions: [q('A?', 'yes'), q('B?', null)] }))).toBe(
      'S text\n\nQ: A?\nA: yes'
    )
  })
  it('puts a question in the named active section, else in the business one', () => {
    const all = [business, section('Solar'), section('Repairs', { is_active: false })]
    expect(sectionForQuestion(all, ' solar ')?.id).toBe('Solar')
    expect(sectionForQuestion(all, 'Repairs')?.id).toBe(business.id)
    expect(sectionForQuestion(all, null)?.id).toBe(business.id)
    expect(sectionForQuestion([section('Solar')], 'x')).toBeNull()
  })
})

it('takes only the texts out of a draft, never who a section or an answer is', async () => {
  const chain = { from: () => chain, select: () => chain, eq: () => chain,
    order: async () => ({ error: null, data: [{
      ...section('Solar'), live: true, draft: { id: 'of-another-account', kind: 'business', content: 'new' },
      questions: [{ ...q('EMI?', null), created_at: '', live: true, draft: { id: 'x', asked_count: 9, answer: 'Yes' } }],
    }] }) }
  const [found] = await loadKnowledgeSections(chain as unknown as SupabaseClient, 'acc', { draft: true })
  expect(found).toMatchObject({ id: 'Solar', kind: 'service', content: 'new', questions: [{ id: 'EMI?', asked_count: 1, answer: 'Yes' }] })
})
