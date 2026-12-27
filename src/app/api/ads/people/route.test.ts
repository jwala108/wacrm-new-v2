import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ onlyOwn: false }))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    userId: 'u1',
    accountId: 'acc-1',
    supabase: {
      rpc: async () => ({ data: { onlyOwn: h.onlyOwn, stages: [], others: [], ads: [{ id: '11' }] }, error: null }),
      from: () => {
        const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { access_token: 'enc' } }) }
        return chain
      },
    },
  }),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}))
// The token is read by the server's own client; here it is the same stand-in.
vi.mock('@/lib/flows/admin-client', async () => {
  const { supabase: db } = await (await import('@/lib/auth/account')).getCurrentAccount()
  return { supabaseAdmin: () => db }
})

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'secret-token' }))

import { GET } from './route'

const meta = vi.fn<(url: URL) => Response>()
const call = async (query: string) => {
  const res = await GET(new Request(`http://x/api/ads/people?from=2026-12-18&to=2026-12-24&${query}`))
  return { status: res.status, body: await res.json() }
}
const hour = (h: string, spend: string, chats: string) => ({
  hourly_stats_aggregated_by_advertiser_time_zone: `${h}:00:00 - ${h}:59:59`, spend, impressions: '10', inline_link_clicks: '2',
  actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: chats }],
})

beforeEach(() => {
  h.onlyOwn = false
  meta.mockReset()
  vi.stubGlobal('fetch', async (url: string) => meta(new URL(url)))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/ads/people', () => {
  it('adds the hours up in threes, only for the campaigns of this account', async () => {
    meta.mockImplementation((url) => {
      if (url.pathname.endsWith('/11')) {
        return Response.json({ id: '11', name: 'A', account_id: '9', adset: { id: 's', name: 'S' }, campaign: { id: 'c9', name: 'C' } })
      }
      expect(url.searchParams.get('filtering')).toBe(
        '[{"field":"campaign.id","operator":"IN","value":["c9"]},{"field":"ad.id","operator":"IN","value":["77"]}]')
      return Response.json({ data: [hour('09', '10', '1'), hour('11', '5', '2'), hour('12', '1', '0')] })
    })
    expect((await call('by=time&ad=77')).body).toEqual({
      state: 'ok',
      rows: [
        { key: '9', spend: 15, impressions: 20, clicks: 4, chats: 3 },
        { key: '12', spend: 1, impressions: 10, clicks: 2, chats: 0 },
      ],
    })
  })

  it('says what is wrong, and refuses what it must', async () => {
    meta.mockImplementation(() => Response.json({ error: { message: 'no', code: 200 } }, { status: 400 }))
    expect((await call('by=age')).body).toEqual({ state: 'access', rows: [] })
    expect((await call('by=name')).status).toBe(400)
    h.onlyOwn = true
    expect((await call('by=age')).status).toBe(403)
  })
})
