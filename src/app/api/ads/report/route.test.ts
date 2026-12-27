import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  leads: {} as Record<string, unknown>,
  config: { access_token: 'enc' } as { access_token: string } | null,
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    userId: 'u1',
    accountId: 'acc-1',
    supabase: {
      rpc: h.rpc,
      from: () => {
        const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: h.config }) }
        return chain
      },
    },
  }),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}))
// The token is read by the server's own client; here it is the same stand-in.
vi.mock('@/lib/flows/admin-client', async () => {
  const { supabase: db } = await (await import('@/lib/auth/account')).getCurrentAccount()
  return { supabaseAdmin: () => ({ from: db.from }) }
})

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'secret-token' }))

import { GET } from './route'

const ad = (id: string) => ({ id, headline: 'H', body: null, leads: 4, won: 1, lost: 0, reached: [4, 1] })
const node = (id: string, account = '9') => ({
  id, name: `ad ${id}`, account_id: account, adset: { id: 's', name: 'S' }, campaign: { id: `c${account}`, name: 'C' },
})
const spend = (id: string, amount: string, currency = 'INR') => ({
  ad_id: id, ad_name: `ad ${id}`, adset_id: 's', adset_name: 'S', campaign_id: 'c9', campaign_name: 'C',
  spend: amount, account_currency: currency,
})
const refuse = (code: number) => Response.json({ error: { message: 'no', code } }, { status: 400 })

const meta = vi.fn<(url: URL) => Response>()
const call = async () => {
  const res = await GET(new Request('http://x/api/ads/report?from=2026-12-18&to=2026-12-24&tz=Asia/Kolkata'))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  h.config = { access_token: 'enc' }
  h.leads = {
    onlyOwn: false,
    stages: [{ id: 's1', name: 'Enquiry', target: 180 }, { id: 's2', name: 'Converted', target: null }],
    others: [],
    ads: [ad('11')],
  }
  h.rpc.mockReset().mockImplementation(async () => ({ data: h.leads, error: null }))
  meta.mockReset()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer secret-token')
    expect(url).not.toContain('secret-token')
    return meta(new URL(url))
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/ads/report', () => {
  it('adds names and spend from Meta, over all pages', async () => {
    meta.mockImplementation((url) => {
      if (url.pathname.endsWith('/11')) return Response.json(node('11'))
      if (url.pathname.endsWith('/act_9')) return Response.json({ timezone_name: 'Asia/Kolkata' })
      expect(url.pathname).toMatch(/\/act_9\/insights$/)
      expect(JSON.parse(url.searchParams.get('time_range')!)).toEqual({ since: '2026-12-18', until: '2026-12-24' })
      expect(url.searchParams.get('filtering')).toContain('"c9"')
      return url.searchParams.get('after')
        ? Response.json({ data: [spend('12', '50')], paging: { cursors: { after: 'z' } } })
        : Response.json({ data: [spend('11', '720.5')], paging: { next: 'more', cursors: { after: 'n' } } })
    })
    const { body } = await call()
    expect(body).toMatchObject({ spend: 'ok', currency: 'INR' })
    expect(body.ads.map((a: { id: string; name: string; spend: number }) => [a.id, a.name, a.spend])).toEqual([
      ['11', 'ad 11', 720.5],
      ['12', 'ad 12', 50],
    ])
    expect(h.rpc.mock.calls.filter(([fn]) => fn === 'ad_leads')).toHaveLength(1)
  })

  it("counts the leads in the ad account's days", async () => {
    h.rpc.mockImplementation(async (_, args: { p_tz: string }) => ({
      data: args.p_tz === 'America/New_York' ? { ...h.leads, ads: [{ ...ad('11'), leads: 9 }] } : h.leads,
      error: null,
    }))
    meta.mockImplementation((url) =>
      url.pathname.endsWith('/11') ? Response.json(node('11'))
      : url.pathname.endsWith('/insights') ? Response.json({ data: [spend('11', '100')] })
      : Response.json({ timezone_name: 'America/New_York' }))
    expect((await call()).body.ads[0]).toMatchObject({ leads: 9, spend: 100 })
    expect(h.rpc).toHaveBeenLastCalledWith('ad_leads', {
      p_from: '2026-12-18', p_to: '2026-12-24', p_tz: 'America/New_York',
    })
  })

  it('refuses dates that are none', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '22007', message: 'invalid input syntax for type date' } })
    expect((await call()).status).toBe(400)
  })

  it.each([[190, 'token'], [200, 'access'], [100, 'access'], [2, 'failed']])(
    'still shows the leads when Meta answers %s',
    async (code, state) => {
      meta.mockImplementation(() => refuse(code))
      const { status, body } = await call()
      expect(status).toBe(200)
      expect(body.spend).toBe(state)
      expect(body.ads[0]).toMatchObject({ headline: 'H', leads: 4, spend: null })
    },
  )

  it('keeps the names when only the spend is refused', async () => {
    meta.mockImplementation((url) => (url.pathname.endsWith('/insights') ? refuse(200) : Response.json(node('11'))))
    expect((await call()).body).toMatchObject({ spend: 'access', ads: [{ name: 'ad 11', spend: null }] })
  })

  it('says so when some ads are not known', async () => {
    h.leads.ads = [ad('11'), ad('13'), ad('unknown')]
    meta.mockImplementation((url) =>
      url.pathname.endsWith('/13') ? refuse(100)
      : url.pathname.endsWith('/insights') ? Response.json({ data: [spend('11', '100')] })
      : Response.json(node('11')))
    const { body } = await call()
    expect(body.spend).toBe('partial')
    expect(body.ads.map((a: { spend: number | null }) => a.spend)).toEqual([100, null, null])

    h.leads.ads = [ad('11'), { ...ad('13'), leads: 0, won: 0, reached: [0, 0] }]
    expect((await call()).body.spend).toBe('ok')
  })

  it('does not add up two currencies', async () => {
    h.leads.ads = [ad('11'), ad('21')]
    meta.mockImplementation((url) =>
      url.pathname.endsWith('/11') ? Response.json(node('11'))
      : url.pathname.endsWith('/21') ? Response.json(node('21', '8'))
      : Response.json({ data: [spend('11', '1', url.pathname.includes('act_9') ? 'INR' : 'USD')] }))
    expect((await call()).body).toMatchObject({ spend: 'mixed', ads: [{ spend: null }, { spend: null }] })
  })

  it('gives no spend to a member who sees only their own leads', async () => {
    h.leads.onlyOwn = true
    meta.mockImplementation((url) => {
      expect(url.pathname).not.toContain('insights')
      return Response.json(node('11'))
    })
    expect((await call()).body).toMatchObject({ spend: 'hidden', ads: [{ name: 'ad 11', spend: null }] })
  })

  it('works without WhatsApp and without ads', async () => {
    h.config = null
    expect((await call()).body.spend).toBe('not_connected')
    h.leads.ads = []
    expect((await call()).body).toMatchObject({ spend: 'ok', ads: [] })
    expect(meta).not.toHaveBeenCalled()
  })
})
