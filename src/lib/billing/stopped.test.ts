import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import type { ProviderConfig } from '@/lib/ai/types'
import { refuseUnpaid } from './stopped'

const db = (late: boolean) => ({ rpc: vi.fn(async () => ({ data: late, error: null })) })
const on = (billed: boolean) => ({ sold: { billed } }) as Pick<ProviderConfig, 'sold'>
const ask = (d: ReturnType<typeof db>, config: Pick<ProviderConfig, 'sold'>) => refuseUnpaid(d as unknown as SupabaseClient, 'acct', config)

describe('an unpaid bill', () => {
  it('stops what runs on the key of the platform', async () => {
    await expect(ask(db(true), on(true))).rejects.toMatchObject({ code: 'unpaid', status: 402 })
    await expect(ask(db(false), on(true))).resolves.toBeUndefined()
  })
  it('leaves a key of the account or its agency alone', async () => {
    const d = db(true)
    await ask(d, {})
    await ask(d, on(false))
    expect(d.rpc).not.toHaveBeenCalled()
  })
})
