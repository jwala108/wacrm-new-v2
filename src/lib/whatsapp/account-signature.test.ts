import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { encrypt } from './encryption'
import { resolveWebhookSigner } from './account-signature'

const ENV_SECRET = process.env.META_APP_SECRET!

function sign(body: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex')
}

interface Fixture {
  configs: { account_id: string; waba_id: string | null; phone_number_id: string | null }[]
  secrets: { account_id: string; meta_app_secret: string }[]
}

type InCall = { table: string; column: string; values: unknown[] }

function makeDb(fixture: Fixture) {
  const calls: InCall[] = []
  const db = {
    from(table: string) {
      return {
        select: () => ({
          in: (column: string, values: unknown[]) => {
            calls.push({ table, column, values })
            const rows =
              table === 'whatsapp_config'
                ? fixture.configs.filter((r) =>
                    values.includes((r as Record<string, unknown>)[column]),
                  )
                : table === 'account_meta_app_secrets'
                  ? fixture.secrets.filter((r) => values.includes(r.account_id))
                  : []
            return Promise.resolve({ data: rows, error: null })
          },
        }),
      }
    },
  }
  return { db: db as unknown as SupabaseClient, calls }
}

function deliveryFor(phoneNumberIds: string[], wabaId = '999'): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: wabaId,
        changes: phoneNumberIds.map((id) => ({
          field: 'messages',
          value: { metadata: { phone_number_id: id } },
        })),
      },
    ],
  })
}

const ONE_ACCOUNT: Fixture = {
  configs: [{ account_id: 'acc-1', waba_id: '999', phone_number_id: '111' }],
  secrets: [{ account_id: 'acc-1', meta_app_secret: encrypt('S1') }],
}

describe('resolveWebhookSigner', () => {
  it('returns the env signer when META_APP_SECRET signed the body, without touching the db', async () => {
    const { db, calls } = makeDb(ONE_ACCOUNT)
    const body = deliveryFor(['111'])
    const signer = await resolveWebhookSigner(db, body, sign(body, ENV_SECRET))
    expect(signer).toEqual({ secret: ENV_SECRET, hasOtherApps: false, source: 'env' })
    expect(calls).toEqual([])
  })

  it('returns an account signer when the body is signed with the secret of the account behind the named number', async () => {
    const { db } = makeDb(ONE_ACCOUNT)
    const body = deliveryFor(['111'])
    const signer = await resolveWebhookSigner(db, body, sign(body, 'S1'))
    expect(signer).toEqual({ secret: 'S1', hasOtherApps: true, source: 'account' })
  })

  it('returns null when no env or account secret signed the body', async () => {
    const { db } = makeDb(ONE_ACCOUNT)
    const body = deliveryFor(['111'])
    expect(await resolveWebhookSigner(db, body, sign(body, 'wrong'))).toBeNull()
  })

  it('returns null for invalid JSON that no env secret signed', async () => {
    const { db, calls } = makeDb(ONE_ACCOUNT)
    const body = '{not json'
    expect(await resolveWebhookSigner(db, body, sign(body, 'S1'))).toBeNull()
    expect(calls).toEqual([])
  })

  it('returns null for a missing header', async () => {
    const { db } = makeDb(ONE_ACCOUNT)
    expect(await resolveWebhookSigner(db, deliveryFor(['111']), null)).toBeNull()
  })

  it.each([
    ['no hex', 'sha256='],
    ['short hex', 'sha256=' + 'a'.repeat(63)],
    ['long hex', 'sha256=' + 'a'.repeat(65)],
    ['upper-case hex', 'sha256=' + 'A'.repeat(64)],
    ['non-hex', 'sha256=' + 'z'.repeat(64)],
    ['trailing text', 'sha256=' + 'a'.repeat(64) + ' x'],
    ['another algorithm', 'sha1=' + 'a'.repeat(40)],
  ])('returns null with no db call for a malformed header (%s)', async (_label, header) => {
    const { db, calls } = makeDb(ONE_ACCOUNT)
    expect(await resolveWebhookSigner(db, deliveryFor(['111']), header)).toBeNull()
    expect(calls).toEqual([])
  })

  it('skips a stored secret that cannot be decrypted and still matches another account', async () => {
    const { db } = makeDb({
      configs: [
        { account_id: 'acc-bad', waba_id: '999', phone_number_id: '111' },
        { account_id: 'acc-2', waba_id: '999', phone_number_id: '222' },
      ],
      secrets: [
        { account_id: 'acc-bad', meta_app_secret: 'garbage' },
        { account_id: 'acc-2', meta_app_secret: encrypt('S2') },
      ],
    })
    const body = deliveryFor(['111', '222'])
    expect(await resolveWebhookSigner(db, body, sign(body, 'S2'))).toEqual({
      secret: 'S2',
      hasOtherApps: true,
      source: 'account',
    })
  })

  it('queries at most 20 phone numbers when a body names 50', async () => {
    const { db, calls } = makeDb(ONE_ACCOUNT)
    const ids = Array.from({ length: 50 }, (_, i) => String(1000 + i))
    const body = deliveryFor(ids)
    await resolveWebhookSigner(db, body, sign(body, 'wrong'))
    const numberQueries = calls.filter(
      (c) => c.table === 'whatsapp_config' && c.column === 'phone_number_id',
    )
    expect(numberQueries.length).toBeGreaterThan(0)
    for (const q of numberQueries) expect(q.values.length).toBeLessThanOrEqual(20)
  })

  it('queries at most 20 WABA ids and dedupes account ids', async () => {
    const configs = Array.from({ length: 30 }, (_, i) => ({
      account_id: 'acc-shared',
      waba_id: String(5000 + i),
      phone_number_id: null,
    }))
    const { db, calls } = makeDb({ configs, secrets: [] })
    const body = JSON.stringify({
      entry: configs.map((c) => ({ id: c.waba_id, changes: [] })),
    })
    await resolveWebhookSigner(db, body, sign(body, 'wrong'))
    const wabaQuery = calls.find((c) => c.column === 'waba_id')!
    expect(wabaQuery.values.length).toBe(20)
    const secretQuery = calls.find((c) => c.table === 'account_meta_app_secrets')!
    expect(secretQuery.values).toEqual(['acc-shared'])
  })
})
