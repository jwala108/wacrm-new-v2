import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stored: null as Record<string, unknown> | null,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  updates: [] as Record<string, unknown>[],
  mayUseOwnKey: true,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => {
    throw new Error('not used')
  },
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'admin',
    supabase: {
      rpc: async (name: string) => ({ data: name === 'may_use_own_ai_key' && h.mayUseOwnKey, error: null }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: h.stored, error: null }),
            single: async () => ({ data: h.stored, error: null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            h.updates.push(patch)
            return { error: null }
          },
        }),
      }),
    },
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

// The token is read by the server's own client; here it is the same stand-in.
vi.mock('@/lib/flows/admin-client', async () => {
  const { supabase: db } = await (await import('@/lib/auth/account')).requireRole('admin')
  return { supabaseAdmin: () => db }
})

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain:${value}`,
  encrypt: (value: string) => `enc:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
  },
}))

vi.mock('@/lib/ai/embeddings', () => ({
  embedTexts: async () => [],
}))

import { PATCH, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.updates = []
  h.mayUseOwnKey = true
  h.stored = {
    id: 'cfg-1',
    provider: 'openai_compatible',
    model: 'm',
    base_url: 'https://8.8.8.8/v1',
    api_key: 'enc-key',
  }
})

describe('POST /api/ai/config stored key reuse', () => {
  it('keeps the stored key when only non-credential fields change', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://8.8.8.8/v1',
      system_prompt: 'Be brief',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]).not.toHaveProperty('api_key')
  })

  it('reuses the stored key when the model changes on the same endpoint', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm2', base_url: 'https://8.8.8.8/v1/' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'plain:enc-key', baseUrl: 'https://8.8.8.8/v1/' },
    ])
  })

  it('refuses to move the stored key to a new base URL', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://1.1.1.1/v1' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('refuses to move the stored key to a new provider', async () => {
    const res = await post({ provider: 'anthropic', model: 'claude' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('saves a new base URL together with a freshly entered key', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://1.1.1.1/v1',
      api_key: 'new-key',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'new-key', baseUrl: 'https://1.1.1.1/v1' },
    ])
    expect(h.updates[0]).toMatchObject({ base_url: 'https://1.1.1.1/v1', api_key: 'enc:new-key' })
  })

  it('keeps another model as a draft while the agent answers customers', async () => {
    h.stored = { ...h.stored, is_active: true, auto_reply_enabled: true, draft: null }
    const res = await post({ provider: 'openai_compatible', model: 'm2', base_url: 'https://8.8.8.8/v1' })
    expect(res.body).toEqual({ success: true, draft: true })
    expect(h.updates).toEqual([{ provider: 'openai_compatible', base_url: 'https://8.8.8.8/v1' }, { draft: { model: { name: 'm2' } } }])
  })

  it('takes no new key when the platform does not offer it, and leaves the old one alone', async () => {
    h.mayUseOwnKey = false
    const same = { provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' }
    expect((await post({ ...same, api_key: 'new-key' })).status).toBe(403)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
    expect((await post(same)).status).toBe(200)
  })
})

describe('PATCH /api/ai/config', () => {
  const patch = (body: Record<string, unknown>) =>
    PATCH(
      new Request('http://t/api/ai/config', { method: 'PATCH', body: JSON.stringify(body) }),
    ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>

  it('touches only the fields that were sent', async () => {
    h.stored = { is_active: true, auto_reply_enabled: true, draft_enabled: true }
    expect((await patch({ handoff_message: ' One moment. ' })).status).toBe(200)
    expect(h.updates).toEqual([{ handoff_message: 'One moment.' }])
  })

  it('stores null for the ready-made instructions', async () => {
    h.stored = { is_active: true }
    await patch({ system_prompt: null })
    expect(h.updates).toEqual([{ system_prompt: null }])
  })

  it('keeps new instructions as a draft while the agent answers customers', async () => {
    h.stored = { is_active: true, auto_reply_enabled: true, draft_enabled: true, system_prompt: 'old', draft: null }
    await patch({ system_prompt: 'new' })
    expect(h.updates).toEqual([{ draft: { prompt: 'new' } }])
  })

  it('writes into Live at once, whatever waits in the draft', async () => {
    h.stored = { is_active: true, auto_reply_enabled: true, system_prompt: 'old', draft: { prompt: 'draft', model: { name: 'm2' } } }
    expect((await patch({ system_prompt: 'new', target: 'live' })).body).toEqual({ success: true })
    expect(h.updates[0]).toEqual({ system_prompt: 'new' })
    expect(h.updates[1]).toEqual({ draft: { prompt: 'draft', model: { name: 'm2' } } })
  })

  it('has no draft left once its text is saved into Live', async () => {
    // The stand-in does not apply updates: this is the row as it is after the first one.
    h.stored = { is_active: true, auto_reply_enabled: true, system_prompt: 'new', draft: { prompt: 'new' } }
    await patch({ system_prompt: 'new', target: 'live' })
    expect(h.updates).toEqual([{ system_prompt: 'new' }, { draft: null }])
  })

  it('keeps a draft as a draft while the agent is off', async () => {
    h.stored = { is_active: true, auto_reply_enabled: false, system_prompt: 'old', draft: null }
    await patch({ system_prompt: 'new', target: 'draft' })
    expect(h.updates).toEqual([{ draft: { prompt: 'new' } }])
    expect((await patch({ system_prompt: 'x', target: 'elsewhere' })).status).toBe(400)
  })

  it('keeps drafts working when the agent is switched off', async () => {
    h.stored = { is_active: true, auto_reply_enabled: true, draft_enabled: true }
    await patch({ auto_reply_enabled: false })
    expect(h.updates).toEqual([
      { auto_reply_enabled: false, draft_enabled: true, is_active: true },
    ])
  })

  it('does not wake up a part that the old master switch had off', async () => {
    h.stored = { is_active: false, auto_reply_enabled: true, draft_enabled: true }
    await patch({ draft_enabled: true })
    expect(h.updates).toEqual([
      { auto_reply_enabled: false, draft_enabled: true, is_active: true },
    ])
  })

  it('needs a connection first and something to change', async () => {
    h.stored = null
    expect((await patch({ draft_enabled: true })).status).toBe(400)
    h.stored = { is_active: true }
    expect((await patch({})).status).toBe(400)
    expect(h.updates).toEqual([])
  })
})
