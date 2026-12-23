import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { refuseUnlessCron } from './auth'

const db = {
  from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { cron_secret: 'db-secret' }, error: null }) }) }),
} as unknown as SupabaseClient
const statusFor = async (secret?: string) => {
  const request = new Request('http://localhost/x', { headers: secret ? { 'x-cron-secret': secret } : {} })
  return (await refuseUnlessCron(request, db))?.status ?? 'let in'
}

describe('refuseUnlessCron', () => {
  beforeEach(() => vi.stubEnv('AUTOMATION_CRON_SECRET', 'env-secret'))
  afterEach(() => vi.unstubAllEnvs())

  it('lets in the timer and an outside scheduler', async () => {
    expect(await statusFor('db-secret')).toBe('let in')
    expect(await statusFor('env-secret')).toBe('let in')
  })
  it('refuses everyone else, also when no secret is set', async () => {
    expect(await statusFor()).toBe(401)
    expect(await statusFor('wrong')).toBe(401)
    vi.stubEnv('AUTOMATION_CRON_SECRET', '')
    expect(await statusFor('')).toBe(401)
    expect(await statusFor('env-secret')).toBe(401)
  })
})
