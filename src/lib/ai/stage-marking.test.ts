import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  analyzeChat: vi.fn(),
  secondCheck: vi.fn(),
  loadStages: vi.fn(),
  preview: vi.fn(),
  dispatch: vi.fn(),
  contactStage: 'new' as string | null,
  moveWins: true,
  past: [] as Record<string, unknown>[],
  lastMove: null as Record<string, unknown> | null,
  moves: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
  nameByTeam: true,
  rpc: vi.fn(),
}))

vi.mock('./stage-analysis', async (original) => ({
  ...(await original<typeof import('./stage-analysis')>()),
  analyzeChat: h.analyzeChat,
  secondCheck: h.secondCheck,
}))
vi.mock('./stage-rules', async (original) => ({
  ...(await original<typeof import('./stage-rules')>()),
  loadStagesWithRules: h.loadStages,
}))
vi.mock('./usage', () => ({ logAiUsage: vi.fn() }))
vi.mock('@/lib/capi/dispatch', () => ({
  previewLeadStageEvent: h.preview,
  dispatchLeadStageEvent: h.dispatch,
}))

import { markLeadStage, wasAlreadyRefused, wasSetByPerson } from './stage-marking'

/** Every filter chains; what a query resolves to depends on its table. */
function table(name: string) {
  let kind = 'read'
  const result = () => {
    if (name === 'contacts') {
      return kind === 'read'
        ? { data: { lead_stage_id: h.contactStage, name_by_team: h.nameByTeam }, error: null }
        : { data: h.moveWins ? [{ id: 'c-1' }] : [], error: null }
    }
    if (name === 'lead_stage_history') return { data: h.lastMove, error: null }
    return { data: kind === 'read' ? h.past : null, error: null }
  }
  const chain: Record<string, unknown> = {
    then: (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok),
    maybeSingle: () => Promise.resolve(result()),
    single: () => Promise.resolve({ data: { id: 'log-1' }, error: null }),
    update: (patch: Record<string, unknown>) => {
      kind = 'write'
      if (name === 'contacts') h.moves.push(patch)
      return chain
    },
    insert: (row: Record<string, unknown>) => {
      kind = 'write'
      h.inserted.push(row)
      return chain
    },
  }
  for (const m of ['select', 'eq', 'is', 'order', 'limit']) chain[m] = () => chain
  return chain
}
const db = { from: table, rpc: h.rpc } as unknown as SupabaseClient

const base = {
  color: '#000000',
  meta_event: null,
  meta_event_enabled: true,
  is_default: false,
}
const STAGES = [
  {
    ...base,
    id: 'new',
    name: 'New',
    position: 0,
    is_default: true,
    kind: 'open',
    mode: 'ask',
    rule: '',
  },
  {
    ...base,
    id: 'good',
    name: 'Good',
    position: 1,
    kind: 'open',
    mode: 'ask',
    rule: 'wants it',
  },
  {
    ...base,
    id: 'lost',
    name: 'Lost',
    position: 2,
    kind: 'closed',
    mode: 'automatic',
    rule: 'says no',
  },
]
const run = () =>
  markLeadStage({
    db,
    config: { provider: 'openai', model: 'm', apiKey: 'k', baseUrl: null },
    accountId: 'a-1',
    conversationId: 'v-1',
    contactId: 'c-1',
    messages: [
      { role: 'user', content: 'haan chahiye' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'nahi chahiye' },
    ],
  })
const decide = (stageId: string, quotes: string[]) =>
  h.analyzeChat.mockResolvedValue({
    cameFor: '',
    wants: '',
    checks: [],
    usage: null,
    decision: { stageId, quotes },
  })

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, {
    contactStage: 'new',
    moveWins: true,
    past: [],
    lastMove: null,
    moves: [],
    inserted: [],
  })
  h.loadStages.mockResolvedValue(STAGES)
  h.secondCheck.mockResolvedValue({ agrees: true, usage: null })
  h.preview.mockResolvedValue(null)
  decide('lost', ['nahi chahiye'])
})

describe('markLeadStage', () => {
  it('moves the lead by itself on an automatic stage and tells the event sender', async () => {
    expect(await run()).toBe('applied')
    expect(h.moves).toEqual([{ lead_stage_id: 'lost' }])
    expect(h.inserted[0]).toMatchObject({
      status: 'applied',
      previous_stage_id: 'new',
    })
    expect(h.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ stageId: 'lost', previousStageId: 'new' })
    )
  })

  it('only suggests on an ask-first stage', async () => {
    decide('good', ['haan chahiye'])
    expect(await run()).toBe('pending')
    expect(h.moves).toEqual([])
    expect(h.dispatch).not.toHaveBeenCalled()
    expect(h.inserted[0]).toMatchObject({
      status: 'pending',
      quotes: ['haan chahiye'],
    })
  })

  it('does nothing when the second check disagrees', async () => {
    h.secondCheck.mockResolvedValue({ agrees: false, usage: null })
    expect(await run()).toBe('none')
    expect(h.inserted).toEqual([])
  })

  it('goes on by itself from an open stage a person chose', async () => {
    h.lastMove = { changed_by: 'user-1', changed_at: '2026-01-01T10:00:00Z', from_stage_id: null }
    expect(await run()).toBe('applied')
  })

  it('asks before it repeats a move a person took back', async () => {
    h.lastMove = { changed_by: 'user-1', changed_at: '2026-01-01T10:00:00Z', from_stage_id: 'lost' }
    expect(await run()).toBe('pending')
    expect(h.moves).toEqual([])
  })

  it('asks before it takes a lead out of an end stage a person chose', async () => {
    h.loadStages.mockResolvedValue(STAGES.map((s) => ({ ...s, mode: 'automatic' })))
    h.contactStage = 'lost'
    decide('good', ['haan chahiye'])
    h.lastMove = { changed_by: 'user-1', changed_at: '2026-01-01T10:00:00Z', from_stage_id: 'new' }
    expect(await run()).toBe('pending')
    h.lastMove = { changed_by: null, changed_at: '2026-01-01T10:00:00Z', from_stage_id: 'new' }
    expect(await run()).toBe('applied')
  })

  it('asks when the account wants to confirm events before they go to Meta', async () => {
    h.preview.mockResolvedValue({ event: 'QualifiedLead', confirm: true })
    expect(await run()).toBe('pending')
  })

  it('does not log or send anything when a person moved the lead in the meantime', async () => {
    h.moveWins = false
    expect(await run()).toBe('none')
    expect(h.inserted).toEqual([])
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('does not ask twice about the same thing', async () => {
    decide('good', ['haan chahiye'])
    h.past = [
      {
        stage_id: 'good',
        status: 'pending',
        quotes: ['haan chahiye'],
        resolved_at: null,
      },
    ]
    expect(await run()).toBe('none')
    h.past = [
      {
        stage_id: 'good',
        status: 'ignored',
        quotes: ['Haan, chahiye!'],
        resolved_at: 'x',
      },
    ]
    expect(await run()).toBe('none')
    expect(h.secondCheck).not.toHaveBeenCalled()
  })

  it('needs something new before a Lost lead moves again', async () => {
    h.contactStage = 'lost'
    decide('good', ['old words'])
    expect(await run()).toBe('none')
    decide('good', ['haan chahiye'])
    expect(await run()).toBe('pending')
  })

  it('starts no call without rules', async () => {
    h.loadStages.mockResolvedValue(STAGES.map((s) => ({ ...s, rule: '' })))
    expect(await run()).toBe('none')
    expect(h.analyzeChat).not.toHaveBeenCalled()
  })

  it('throws when the model does not answer, so that the timer tries again', async () => {
    h.analyzeChat.mockRejectedValue(new Error('timeout'))
    await expect(run()).rejects.toThrow('timeout')
  })
})

describe('helpers', () => {
  it('a refused stage can come up again once the customer says something new', () => {
    const past = [
      {
        stage_id: 's',
        status: 'ignored',
        quotes: ['yes please'],
        resolved_at: null,
      },
    ]
    expect(wasAlreadyRefused(past, 's', ['Yes, please'])).toBe(true)
    expect(wasAlreadyRefused(past, 's', ['yes please', 'send the link'])).toBe(false)
    expect(wasAlreadyRefused(past, 'other', ['yes please'])).toBe(false)
  })

  it('an accepted suggestion still counts as the mark of the agent', () => {
    const move = { changed_by: 'u', changed_at: '2026-01-01T10:00:00Z' }
    const accepted = {
      stage_id: 's',
      status: 'accepted',
      quotes: [],
      resolved_at: '2026-01-01T10:00:01Z',
    }
    expect(wasSetByPerson(move, [accepted], 's')).toBe(false)
    expect(wasSetByPerson(move, [], 's')).toBe(true)
    expect(wasSetByPerson({ ...move, changed_at: '2026-01-02T10:00:00Z' }, [accepted], 's')).toBe(
      true
    )
    expect(wasSetByPerson({ ...move, changed_by: null }, [], 's')).toBe(false)
  })
})

describe('the name a customer gives', () => {
  const said = { name: 'Rahul', quote: 'mera naam rahul hai' }
  const answer = (customerName: typeof said | null) =>
    h.analyzeChat.mockResolvedValue({ cameFor: '', wants: '', checks: [], decision: null, customerName, usage: null })
  beforeEach(() => {
    h.rpc.mockReset().mockResolvedValue({ data: true, error: null })
    h.analyzeChat.mockClear()
  })

  it('is saved, and a failure does not stop the stage check', async () => {
    h.nameByTeam = false
    h.contactStage = 'new'
    answer(said)
    h.rpc.mockResolvedValue({ data: null, error: { message: 'down' } })
    await expect(run()).resolves.toBe('none')
    expect(h.rpc).toHaveBeenCalledWith('save_customer_name', {
      p_contact: 'c-1', p_account: 'a-1', p_name: 'Rahul', p_quote: said.quote,
    })
  })

  it('is not looked for when the team typed one', async () => {
    h.nameByTeam = true
    h.contactStage = 'new'
    answer(said)
    await run()
    expect(h.analyzeChat.mock.calls[0][0].withName).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('costs no extra call where no stage is left, unless we asked for the name', async () => {
    h.nameByTeam = false
    h.loadStages.mockResolvedValue([STAGES[0]])
    answer(said)
    await run()
    expect(h.analyzeChat).not.toHaveBeenCalled()
    await markLeadStage({
      db, config: { provider: 'openai', model: 'm', apiKey: 'k', baseUrl: null }, accountId: 'a-1', conversationId: 'v-1', contactId: 'c-1',
      messages: [{ role: 'assistant', content: 'Aapka naam?' }, { role: 'user', content: 'Rahul' }],
    })
    expect(h.rpc).toHaveBeenCalledOnce()
  })
})
