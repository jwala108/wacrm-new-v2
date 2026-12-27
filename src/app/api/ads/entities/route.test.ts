import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, log: vi.fn() }))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    expect(role).toBe('admin')
    return {
      userId: 'u1',
      accountId: 'acc-1',
      supabase: { rpc: async () => ({ data: true, error: null }) },
    }
  },
  getCurrentAccount: vi.fn(),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const data = table === 'ad_settings' ? h.settings : { access_token: 'enc' }
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data, error: null }) }
      return chain
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}))
vi.mock('@/lib/account/log-team', () => ({ logTeam: h.log }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'secret-token' }))

import { POST } from './route'

const campaign = { id: '71', name: 'Diwali', account_id: '5', status: 'PAUSED', effective_status: 'PAUSED', daily_budget: '150000' }
let writes: { path: string; body: string }[] = []
let live = campaign
const call = async (body: object) => {
  const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  h.settings = { ad_account_id: '5', can_change: true, daily_limit: '2000' }
  h.log.mockReset()
  writes = []
  live = campaign
  vi.stubGlobal('fetch', async (raw: string, init: RequestInit) => {
    const { pathname } = new URL(raw)
    if (init.method === 'POST') {
      writes.push({ path: pathname.split('/').pop()!, body: String(init.body) })
      return Response.json({ success: true })
    }
    if (pathname.endsWith('/act_5')) return Response.json({ account_id: '5', name: 'A', currency: 'INR', account_status: 1 })
    if (pathname.endsWith('/campaigns')) return Response.json({ data: [live, { ...campaign, id: '72', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '50000' }] })
    if (pathname.endsWith('/adsets') || pathname.endsWith('/ads')) return Response.json({ data: [] })
    return Response.json(live)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/ads/entities', () => {
  const on = { id: '71', level: 'campaign', on: true, seen: false }

  it('switches one on and writes it down', async () => {
    expect((await call(on)).status).toBe(200)
    expect(writes).toEqual([{ path: '71', body: 'status=ACTIVE' }])
    expect(h.log).toHaveBeenCalledWith('acc-1', 'u1', 'Data', 'ad_on', { name: 'Diwali' })
  })

  it('sends a budget in coins', async () => {
    await call({ id: '71', level: 'campaign', budget: 1000, seen: 1500 })
    expect(writes).toEqual([{ path: '71', body: 'daily_budget=100000' }])
  })

  it.each([
    ['changes are not allowed', () => { h.settings.can_change = false }, on, 403, 'off'],
    ['over the daily limit', () => { h.settings.daily_limit = '1999' }, on, 422, 'limit'],
    ['Meta has it on already', () => { live = { ...campaign, status: 'ACTIVE' } }, on, 409, 'changed'],
    ['another budget meanwhile', () => {}, { id: '71', level: 'campaign', budget: 900, seen: 400 }, 409, 'changed'],
    ["another company's campaign", () => { live = { ...campaign, account_id: '6' } }, on, 404, 'not_found'],
    ['an id that is a path', () => {}, { ...on, id: '../act_9' }, 400, 'bad_request'],
    ['a budget below nothing', () => {}, { id: '71', level: 'campaign', budget: -5, seen: 1500 }, 400, 'bad_request'],
  ])('changes nothing: %s', async (_, prepare, body, status, error) => {
    prepare()
    expect(await call(body)).toMatchObject({ status, body: { error } })
    expect(writes).toEqual([])
    expect(h.log).not.toHaveBeenCalled()
  })
})
