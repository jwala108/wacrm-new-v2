import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { encrypt } from './encryption'
import { forgetRejectedAppSecrets, isSignedByAccountApp } from './app-binding'
import type { WebhookSigner } from './webhook-signature'

const checkAppSecretOwnsToken = vi.hoisted(() => vi.fn())
vi.mock('./meta-api', () => ({ checkAppSecretOwnsToken }))

const ENV_SIGNER: WebhookSigner = { secret: 'env-secret', hasOtherApps: false, source: 'env' }

function makeDb(secretRows: Record<string, string | null>) {
  const lookups: string[] = []
  const db = {
    from(table: string) {
      if (table !== 'account_meta_app_secrets') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: (_column: string, accountId: string) => ({
            maybeSingle: () => {
              lookups.push(accountId)
              const stored = secretRows[accountId]
              return Promise.resolve({
                data: stored == null ? null : { meta_app_secret: stored },
                error: null,
              })
            },
          }),
        }),
      }
    },
  }
  return { db: db as unknown as SupabaseClient, lookups }
}

function config(overrides: Partial<{ account_id: string; meta_app_id: string | null }> = {}) {
  return {
    id: 'cfg-1',
    account_id: 'acc-1',
    access_token: encrypt('token'),
    app_secret_binding: null,
    ...overrides,
  }
}

describe('isSignedByAccountApp', () => {
  beforeEach(() => {
    forgetRejectedAppSecrets()
  })

  it('Review Focus 1: accepts the owner account (no meta_app_id) signed by the single env secret', async () => {
    const { db, lookups } = makeDb({})
    expect(await isSignedByAccountApp(db, config(), ENV_SIGNER)).toBe(true)
    expect(lookups).toEqual([])
    expect(checkAppSecretOwnsToken).not.toHaveBeenCalled()
  })

  it('accepts an account with meta_app_id when its stored secret signed the delivery', async () => {
    const { db, lookups } = makeDb({ 'acc-1': encrypt('S1') })
    const signer: WebhookSigner = { secret: 'S1', hasOtherApps: true, source: 'account' }
    expect(await isSignedByAccountApp(db, config({ meta_app_id: '12345' }), signer)).toBe(true)
    expect(lookups).toEqual(['acc-1'])
  })

  it('Review Focus 2: rejects an account with meta_app_id whose stored secret differs from the signer', async () => {
    const { db } = makeDb({ 'acc-b': encrypt('S-B') })
    const signerA: WebhookSigner = { secret: 'S-A', hasOtherApps: true, source: 'account' }
    expect(
      await isSignedByAccountApp(db, config({ account_id: 'acc-b', meta_app_id: '12345' }), signerA),
    ).toBe(false)
  })

  it('Review Focus 2: rejects an account without its own secret when an account secret signed', async () => {
    const { db } = makeDb({})
    const signerA: WebhookSigner = { secret: 'S-A', hasOtherApps: true, source: 'account' }
    expect(await isSignedByAccountApp(db, config(), signerA)).toBe(false)
    expect(checkAppSecretOwnsToken).not.toHaveBeenCalled()
  })

  it('checks meta_app_id before the single-env-secret shortcut', async () => {
    const { db } = makeDb({ 'acc-1': encrypt('S1') })
    expect(await isSignedByAccountApp(db, config({ meta_app_id: '12345' }), ENV_SIGNER)).toBe(false)
  })

  it('rejects an account with meta_app_id but no stored secret row', async () => {
    const { db } = makeDb({})
    const signer: WebhookSigner = { secret: 'S1', hasOtherApps: true, source: 'account' }
    expect(await isSignedByAccountApp(db, config({ meta_app_id: '12345' }), signer)).toBe(false)
  })

  it('rejects an account whose stored secret cannot be decrypted, without logging the secret', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = makeDb({ 'acc-1': 'not-encrypted' })
    const signer: WebhookSigner = { secret: 'S1', hasOtherApps: true, source: 'account' }
    expect(await isSignedByAccountApp(db, config({ meta_app_id: '12345' }), signer)).toBe(false)
    const logged = errors.mock.calls.flat().join(' ')
    expect(logged).toContain('acc-1')
    expect(logged).not.toContain('S1')
    expect(logged).not.toContain('not-encrypted')
    errors.mockRestore()
  })
})
