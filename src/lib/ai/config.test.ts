import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// decrypt is identity in tests so we don't depend on real ciphertext.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

import { loadAiConfig } from './config'

function dbReturning(row: Record<string, unknown> | null): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  }
  return chain as unknown as SupabaseClient
}

const ROW = {
  provider: 'openai',
  model: 'gpt-x',
  base_url: null,
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  embeddings_api_key: null,
}

describe('loadAiConfig requireActive', () => {
  it('returns null for an inactive config by default', async () => {
    expect(await loadAiConfig(dbReturning(ROW), 'acct')).toBeNull()
  })

  it('returns the config when requireActive is false (Playground path)', async () => {
    const config = await loadAiConfig(dbReturning(ROW), 'acct', {
      requireActive: false,
    })
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai')
    expect(config!.baseUrl).toBeNull()
    expect(config!.apiKey).toBe('plain:enc-key')
  })

  it('returns null when there is no row', async () => {
    expect(
      await loadAiConfig(dbReturning(null), 'acct', { requireActive: false }),
    ).toBeNull()
  })

  it('takes the model of the platform before a key of the account', async () => {
    const sold = {
      id: 'm1', name: 'Swift', model: 'real-name', cost_read: '40', cost_wrote: '200', price_read: '100', price_wrote: '400',
      key: { agency_id: null, provider: 'openai_compatible', base_url: 'https://ai.test/v1', api_key: 'enc-platform' },
    }
    const config = await loadAiConfig(dbReturning({ ...ROW, sold, account: { agency_id: 'ag' } }), 'acct', { requireActive: false })
    expect(config).toMatchObject({ provider: 'openai_compatible', model: 'real-name', apiKey: 'plain:enc-platform' })
    expect(config!.sold).toEqual({ id: 'm1', name: 'Swift', agencyId: 'ag', billed: true, price: { read: 100, wrote: 400 }, cost: { read: 40, wrote: 200 } })
  })

  it('is not configured without any key', async () => {
    expect(await loadAiConfig(dbReturning({ ...ROW, api_key: null }), 'acct', { requireActive: false })).toBeNull()
  })
})
