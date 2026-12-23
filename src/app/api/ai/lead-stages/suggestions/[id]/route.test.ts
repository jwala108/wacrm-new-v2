import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  suggestion: null as Record<string, unknown> | null,
  claimWins: true,
  moveWins: true,
  statuses: [] as unknown[],
  moves: [] as unknown[],
  after: [] as (() => Promise<void>)[],
  dispatch: vi.fn(),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
  after: (work: () => Promise<void>) => h.after.push(work),
}))

function client(table: string) {
  let kind = 'read'
  const result = () =>
    kind === 'read'
      ? { data: h.suggestion, error: null }
      : { data: (table === 'contacts' ? h.moveWins : h.claimWins) ? [{ id: 'x' }] : [], error: null }
  const chain: Record<string, unknown> = {
    then: (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok),
    maybeSingle: () => Promise.resolve(result()),
    update: (patch: Record<string, unknown>) => {
      kind = 'write'
      if (table === 'contacts') h.moves.push(patch.lead_stage_id)
      else h.statuses.push(patch.status)
      return chain
    },
  }
  for (const m of ['select', 'eq', 'is']) chain[m] = () => chain
  return chain
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'a', userId: 'u', supabase: { from: client } }),
  toErrorResponse: (err: unknown) => ({ body: { error: String(err) }, status: 500 }),
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({ from: client }) }))
vi.mock('@/lib/capi/dispatch', () => ({ dispatchLeadStageEvent: h.dispatch }))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const act = (action: string) =>
  POST(new Request('http://t/x', { method: 'POST', body: JSON.stringify({ action }) }), {
    params: Promise.resolve({ id: 's-1' }),
  }) as unknown as Promise<{ status: number }>

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  Object.assign(h, { claimWins: true, moveWins: true, statuses: [], moves: [], after: [] })
  h.suggestion = {
    id: 's-1', contact_id: 'c-1', stage_id: 'good', previous_stage_id: 'new', status: 'pending',
  }
})

describe('POST /api/ai/lead-stages/suggestions/[id]', () => {
  it('accept moves the lead and tells the event sender', async () => {
    expect((await act('accept')).status).toBe(200)
    expect(h.moves).toEqual(['good'])
    await h.after[0]()
    expect(h.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ stageId: 'good', previousStageId: 'new' }),
    )
  })

  it('ignore moves nothing', async () => {
    expect((await act('ignore')).status).toBe(200)
    expect(h.statuses).toEqual(['ignored'])
    expect(h.moves).toEqual([])
  })

  it('undo takes the lead back and sends no event', async () => {
    h.suggestion!.status = 'applied'
    expect((await act('undo')).status).toBe(200)
    expect(h.moves).toEqual(['new'])
    expect(h.after).toEqual([])
  })

  it('a second press does nothing', async () => {
    h.claimWins = false
    expect((await act('accept')).status).toBe(409)
    expect(h.moves).toEqual([])
    h.suggestion!.status = 'accepted'
    expect((await act('accept')).status).toBe(409)
  })

  it('leaves a lead alone that somebody moved in the meantime', async () => {
    h.moveWins = false
    expect((await act('accept')).status).toBe(409)
    expect(h.statuses).toEqual(['accepted', 'replaced'])
    expect(h.after).toEqual([])
  })

  it('refuses unknown actions and unknown rows', async () => {
    expect((await act('delete')).status).toBe(400)
    h.suggestion = null
    expect((await act('accept')).status).toBe(404)
  })
})
