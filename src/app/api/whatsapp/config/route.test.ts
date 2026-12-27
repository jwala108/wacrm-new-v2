import { beforeEach, describe, expect, it, vi } from 'vitest'

let callerRole = 'admin'
let signedIn = true

const configInserts: Record<string, unknown>[] = []
const configUpdates: Record<string, unknown>[] = []
const serviceRoleConfigScopes: [string, unknown][] = []
let userClientConfigWrites = 0
let configDeletes = 0
const secretUpserts: Record<string, unknown>[] = []
const secretUpsertOptions: unknown[] = []
let secretDeletes = 0
let storedSecret: { meta_app_secret: string } | null = null
let secretTableCalls = 0
let failSecretUpsert = false
let failConfigWrite = false
// `table:op` for every service-role write, in call order.
const writeLog: string[] = []

const STORED_CONFIG = {
  id: 'cfg-1',
  phone_number_id: '111222333',
  waba_id: '444555666',
  access_token: 'enc-token',
  status: 'connected',
  registered_at: null,
  verify_token: null as string | null,
  meta_app_id: null as string | null,
}

let storedConfig: Omit<typeof STORED_CONFIG, 'registered_at'> & {
  registered_at: string | null
} | null = null

function makeSupabaseMock() {
  function builder(table: string) {
    const result = () => {
      switch (table) {
        case 'my_membership':
        case 'profiles':
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          }
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null }
        case 'whatsapp_config':
          return { data: storedConfig, error: null }
        default:
          return { data: null, error: null }
      }
    }

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(chain)
    b.insert = vi.fn(() => {
      if (table === 'whatsapp_config') userClientConfigWrites += 1
      return b
    })
    b.update = vi.fn(() => {
      if (table === 'whatsapp_config') userClientConfigWrites += 1
      return b
    })
    b.delete = vi.fn(() => {
      if (table === 'whatsapp_config') configDeletes += 1
      return b
    })
    b.single = vi.fn(async () => result())
    b.maybeSingle = vi.fn(async () => result())
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () =>
        signedIn
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'no session' } },
      ),
    },
    from: vi.fn((table: string) => builder(table)),
  }
}

let supabaseMock = makeSupabaseMock()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}))

const serviceRole = vi.hoisted(() => ({ lookups: 0 }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      serviceRole.lookups += 1
      if (table === 'account_meta_app_secrets') secretTableCalls += 1
      let op = 'select'
      const b: Record<string, unknown> = {}
      let excluded = false
      b.select = vi.fn(() => b)
      b.neq = vi.fn(() => {
        excluded = true
        return b
      })
      b.eq = vi.fn((column: string, value: unknown) => {
        if (table === 'whatsapp_config') serviceRoleConfigScopes.push([column, value])
        return b
      })
      b.insert = vi.fn((row: Record<string, unknown>) => {
        op = 'insert'
        writeLog.push(`${table}:insert`)
        if (table === 'whatsapp_config') configInserts.push(row)
        return b
      })
      b.update = vi.fn((patch: Record<string, unknown>) => {
        op = 'update'
        writeLog.push(`${table}:update`)
        if (table === 'whatsapp_config') configUpdates.push(patch)
        return b
      })
      b.upsert = vi.fn((row: Record<string, unknown>, options: unknown) => {
        op = 'upsert'
        writeLog.push(`${table}:upsert`)
        if (table === 'account_meta_app_secrets') {
          secretUpserts.push(row)
          secretUpsertOptions.push(options)
        }
        return b
      })
      b.delete = vi.fn(() => {
        op = 'delete'
        writeLog.push(`${table}:delete`)
        if (table === 'account_meta_app_secrets') secretDeletes += 1
        return b
      })
      b.maybeSingle = vi.fn(async () => ({
        data:
          table === 'account_meta_app_secrets'
            ? storedSecret
            : // Without a .neq() this is the caller's own row, not the "claimed elsewhere" check.
              table === 'whatsapp_config' && !excluded
              ? storedConfig
              : null,
        error: null,
      }))
      const failure = () => {
        if (table === 'whatsapp_config' && (op === 'insert' || op === 'update') && failConfigWrite) {
          return { message: 'config write failed' }
        }
        if (table === 'account_meta_app_secrets' && op === 'upsert' && failSecretUpsert) {
          return { message: 'secret write failed' }
        }
        return null
      }
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: failure() })
      return b
    }),
  })),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc-token'),
}))

const meta = vi.hoisted(() => ({
  verifyPhoneNumber: vi.fn(async () => ({ id: '111222333', display_phone_number: '+1 555 0100' })),
  listWabaPhoneNumbers: vi.fn(async () => [{ id: '111222333' }]),
  registerPhoneNumber: vi.fn(async () => ({ success: true })),
  subscribeWabaToApp: vi.fn(async () => ({ success: true })),
  getSubscribedApps: vi.fn(async (): Promise<unknown[]> => []),
  inspectAppSecretAndToken: vi.fn(
    async (): Promise<{ ownership: string; tokenAppId: string | null }> => ({
      ownership: 'owner',
      tokenAppId: null,
    }),
  ),
  subscribeAppWebhook: vi.fn(async (): Promise<void> => undefined),
}))
vi.mock('@/lib/whatsapp/meta-api', () => meta)

const signup = vi.hoisted(() => ({ signupSetup: vi.fn(() => ({}) as unknown), exchangeSignupCode: vi.fn(async () => 'client-token') }))
vi.mock('@/lib/whatsapp/embedded-signup', () => signup)

import { DELETE, GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function saveConfig(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone_number_id: '111222333',
        waba_id: '444555666',
        access_token: 'caller-supplied-token',
        pin: '123456',
        ...overrides,
      }),
    }),
  )
}

function metaCallCount() {
  return (
    meta.verifyPhoneNumber.mock.calls.length +
    meta.listWabaPhoneNumbers.mock.calls.length +
    meta.registerPhoneNumber.mock.calls.length +
    meta.subscribeWabaToApp.mock.calls.length +
    meta.getSubscribedApps.mock.calls.length
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  callerRole = 'admin'
  signedIn = true
  storedConfig = null
  configInserts.length = 0
  configUpdates.length = 0
  configDeletes = 0
  serviceRoleConfigScopes.length = 0
  userClientConfigWrites = 0
  secretUpserts.length = 0
  secretUpsertOptions.length = 0
  secretDeletes = 0
  storedSecret = null
  secretTableCalls = 0
  failSecretUpsert = false
  failConfigWrite = false
  writeLog.length = 0
  serviceRole.lookups = 0
  supabaseMock = makeSupabaseMock()
  for (const fn of Object.values(meta)) fn.mockClear()
})

describe('POST /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role before any Meta call', async (role) => {
    callerRole = role

    const res = await saveConfig()

    expect(res.status).toBe(403)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
    expect(configInserts).toHaveLength(0)
    expect(configUpdates).toHaveLength(0)
  })

  it('answers 401 without a session and calls nothing', async () => {
    signedIn = false

    const res = await saveConfig()

    expect(res.status).toBe(401)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
  })

  it.each(['admin', 'owner'])('lets the %s role verify, register, subscribe and save', async (role) => {
    callerRole = role

    const res = await saveConfig()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, saved: true, registered: true })
    expect(meta.verifyPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.listWabaPhoneNumbers).toHaveBeenCalledTimes(1)
    expect(meta.registerPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.subscribeWabaToApp).toHaveBeenCalledTimes(1)
    expect(configInserts).toHaveLength(1)
    expect(configInserts[0]).toMatchObject({ account_id: 'acct-1', user_id: 'user-1' })
  })
})

describe('POST /api/whatsapp/config write path', () => {
  it('inserts a new config through the service role, never the caller session', async () => {
    const res = await saveConfig()

    expect(res.status).toBe(200)
    expect(configInserts).toHaveLength(1)
    expect(userClientConfigWrites).toBe(0)
  })

  it('updates an existing config through the service role, scoped to the caller account', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: null }

    const res = await saveConfig()

    expect(res.status).toBe(200)
    expect(configUpdates).toHaveLength(1)
    expect(userClientConfigWrites).toBe(0)
    expect(serviceRoleConfigScopes).toContainEqual(['account_id', 'acct-1'])
  })
})

describe('POST /api/whatsapp/config registration state', () => {
  const REGISTERED_AT = '2026-01-01T00:00:00.000Z'

  it('clears registered_at when the phone number changes and no PIN is given', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }
    meta.verifyPhoneNumber.mockResolvedValueOnce({
      id: '999888777',
      display_phone_number: '+1 555 0199',
    })
    meta.listWabaPhoneNumbers.mockResolvedValueOnce([{ id: '999888777' }])

    const res = await saveConfig({ phone_number_id: '999888777', pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      saved: true,
      registered: false,
      registration_skipped: true,
    })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpdates).toHaveLength(1)
    expect(configUpdates[0]).toMatchObject({
      phone_number_id: '999888777',
      registered_at: null,
    })
  })

  it('keeps registered_at when the same registered number is saved without a PIN', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }

    const res = await saveConfig({ pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, registered: true, registration_skipped: false })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpdates[0]).toMatchObject({ registered_at: REGISTERED_AT })
  })
})

describe('POST /api/whatsapp/config from the Connect WhatsApp button', () => {
  const connect = () => saveConfig({ access_token: undefined, pin: null, code: 'one-time' })

  it("uses the client's token and registers a new number with a PIN of its own", async () => {
    expect((await connect()).status).toBe(200)
    expect(meta.verifyPhoneNumber).toHaveBeenCalledWith({ phoneNumberId: '111222333', accessToken: 'client-token' })
    expect(meta.registerPhoneNumber).toHaveBeenCalledWith(expect.objectContaining({ pin: expect.stringMatching(/^\d{6}$/) }))
  })

  it('does not register again a number that already works here', async () => {
    storedConfig = { ...STORED_CONFIG, phone_number_id: '111222333', registered_at: '2026-01-01T00:00:00.000Z' }
    expect((await connect()).status).toBe(200)
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
  })

  it('refuses a code while the platform has not set the button up', async () => {
    signup.signupSetup.mockReturnValueOnce(null)
    expect((await connect()).status).toBe(400)
    expect(metaCallCount()).toBe(0)
  })
})

describe('POST /api/whatsapp/config with the client\'s own Meta app', () => {
  const APP_ID = '123456789'
  const APP_SECRET = 'app-secret-plain'

  it('rejects a non-numeric App ID before any Meta call', async () => {
    const res = await saveConfig({ meta_app_id: 'my-app', meta_app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('meta_app_id')
    expect(metaCallCount()).toBe(0)
    expect(configInserts).toHaveLength(0)
  })

  it('asks for the secret when a new App ID comes without one', async () => {
    const res = await saveConfig({ meta_app_id: APP_ID })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('meta_app_secret')
    expect(configInserts).toHaveLength(0)
  })

  it('refuses a secret that does not own the token, naming the secret field', async () => {
    meta.inspectAppSecretAndToken.mockResolvedValueOnce({ ownership: 'not_owner', tokenAppId: null })

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('meta_app_secret')
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
    expect(configInserts).toHaveLength(0)
    expect(secretUpserts).toHaveLength(0)
  })

  it('saves the App ID, stores the secret encrypted and registers the app webhook', async () => {
    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.webhook_setup).toEqual({ ok: true })
    expect(configInserts[0]).toMatchObject({ meta_app_id: APP_ID })
    expect(secretUpserts).toHaveLength(1)
    expect(secretUpserts[0]).toMatchObject({ account_id: 'acct-1' })
    expect(secretUpserts[0].meta_app_secret).toEqual(expect.any(String))
    expect(secretUpserts[0].meta_app_secret).not.toBe(APP_SECRET)
    expect(secretUpsertOptions[0]).toMatchObject({ onConflict: 'account_id' })
    expect(meta.subscribeAppWebhook).toHaveBeenCalledTimes(1)
    const args = meta.subscribeAppWebhook.mock.calls[0] as unknown as [
      { appId: string; appSecret: string; callbackUrl: string; verifyToken: string; fields: string[] },
    ]
    expect(args[0].appId).toBe(APP_ID)
    expect(args[0].appSecret).toBe(APP_SECRET)
    expect(args[0].callbackUrl).toMatch(/\/api\/whatsapp\/webhook$/)
    expect(args[0].verifyToken.length).toBeGreaterThan(0)
    expect(args[0].fields).toContain('messages')
    expect(args[0].fields).toContain('message_template_status_update')
    expect(JSON.stringify(body)).not.toContain(APP_SECRET)
  })

  it("allows a secret Meta can't confirm either way", async () => {
    meta.inspectAppSecretAndToken.mockResolvedValueOnce({ ownership: 'unknown', tokenAppId: null })

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(res.status).toBe(200)
    expect(secretUpserts).toHaveLength(1)
  })

  it('still saves when Meta refuses the app webhook, and returns the manual setup values', async () => {
    meta.subscribeAppWebhook.mockRejectedValueOnce(new Error('Callback verification failed'))

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.saved).toBe(true)
    expect(configInserts).toHaveLength(1)
    expect(secretUpserts).toHaveLength(1)
    expect(body.webhook_setup.ok).toBe(false)
    expect(body.webhook_setup.error).toEqual(expect.any(String))
    expect(body.webhook_setup.callback_url).toMatch(/\/api\/whatsapp\/webhook$/)
    expect(body.webhook_setup.verify_token).toEqual(expect.any(String))
    expect(body.webhook_setup.verify_token.length).toBeGreaterThan(0)
  })

  it('reuses the stored secret when the same App ID is saved again without one', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: APP_ID, verify_token: 'enc-verify' }
    storedSecret = { meta_app_secret: 'enc-secret' }

    const res = await saveConfig({ meta_app_id: APP_ID })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(meta.inspectAppSecretAndToken).toHaveBeenCalledWith({
      accessToken: 'caller-supplied-token',
      appSecret: 'plaintext-token',
    })
    expect(secretUpserts).toHaveLength(0)
    expect(body.webhook_setup).toEqual({ ok: true })
    const args = meta.subscribeAppWebhook.mock.calls[0] as unknown as [{ appSecret: string }]
    expect(args[0].appSecret).toBe('plaintext-token')
  })

  it('keeps the App ID and secret when the fields are omitted', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: APP_ID }
    storedSecret = { meta_app_secret: 'enc-secret' }

    const res = await saveConfig()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(configUpdates[0]).not.toHaveProperty('meta_app_id')
    expect(secretDeletes).toBe(0)
    expect(body.webhook_setup).toEqual({ ok: true })
  })

  it('clears the App ID and deletes the secret when an empty App ID is sent', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: APP_ID }
    storedSecret = { meta_app_secret: 'enc-secret' }

    const res = await saveConfig({ meta_app_id: '' })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(configUpdates[0]).toMatchObject({ meta_app_id: null })
    expect(secretDeletes).toBe(1)
    expect(meta.subscribeAppWebhook).not.toHaveBeenCalled()
    expect(body).not.toHaveProperty('webhook_setup')
  })

  it('without an App ID: no webhook_setup, no app webhook call, no secret write', async () => {
    const res = await saveConfig()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).not.toHaveProperty('webhook_setup')
    expect(meta.subscribeAppWebhook).not.toHaveBeenCalled()
    expect(meta.inspectAppSecretAndToken).not.toHaveBeenCalled()
    expect(secretUpserts).toHaveLength(0)
    expect(secretDeletes).toBe(0)
  })
})

describe('POST /api/whatsapp/config own Meta app: token, App ID and write order', () => {
  const APP_ID = '123456789'
  const APP_SECRET = 'app-secret-plain'

  it('asks for the current App Secret when the saved one no longer matches the token\'s app', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: APP_ID }
    storedSecret = { meta_app_secret: 'enc-secret' }
    meta.inspectAppSecretAndToken.mockResolvedValueOnce({ ownership: 'not_owner', tokenAppId: APP_ID })

    const res = await saveConfig({ meta_app_id: APP_ID })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('meta_app_secret')
    expect(body.error).toMatch(/saved App Secret no longer matches/i)
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
    expect(configUpdates).toHaveLength(0)
  })

  it('checks the stored secret against the token when the App ID field is omitted', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: APP_ID }
    storedSecret = { meta_app_secret: 'enc-secret' }

    await saveConfig()

    expect(meta.inspectAppSecretAndToken).toHaveBeenCalledTimes(1)
  })

  it('refuses an App ID that is not the app which issued the token', async () => {
    meta.inspectAppSecretAndToken.mockResolvedValueOnce({ ownership: 'owner', tokenAppId: '999999999' })

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('meta_app_id')
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
    expect(configInserts).toHaveLength(0)
    expect(secretUpserts).toHaveLength(0)
  })

  it("accepts an App ID equal to the token's app", async () => {
    meta.inspectAppSecretAndToken.mockResolvedValueOnce({ ownership: 'owner', tokenAppId: APP_ID })

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(res.status).toBe(200)
  })

  it('writes the secret before the config row', async () => {
    await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(writeLog).toEqual(['account_meta_app_secrets:upsert', 'whatsapp_config:insert'])
  })

  it('answers 500 and writes no row when the secret cannot be saved', async () => {
    failSecretUpsert = true

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(res.status).toBe(500)
    expect(configInserts).toHaveLength(0)
    expect(configUpdates).toHaveLength(0)
    expect(meta.subscribeAppWebhook).not.toHaveBeenCalled()
  })

  it('removes the just-written secret when the row write fails on a first connect', async () => {
    failConfigWrite = true

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(res.status).toBe(500)
    expect(secretUpserts).toHaveLength(1)
    expect(secretDeletes).toBe(1)
    expect(meta.subscribeAppWebhook).not.toHaveBeenCalled()
  })

  it('puts the previous secret back when the row write fails while switching apps', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: '555555555' }
    storedSecret = { meta_app_secret: 'enc-old-secret' }
    failConfigWrite = true

    const res = await saveConfig({ meta_app_id: APP_ID, meta_app_secret: APP_SECRET })

    expect(res.status).toBe(500)
    expect(secretUpserts).toHaveLength(2)
    expect(secretUpserts[1]).toMatchObject({
      account_id: 'acct-1',
      meta_app_secret: 'enc-old-secret',
    })
    expect(secretDeletes).toBe(0)
  })

  it('owner save with an empty App ID and none stored never touches the secrets table', async () => {
    storedConfig = { ...STORED_CONFIG }

    const res = await saveConfig({ meta_app_id: '' })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(secretTableCalls).toBe(0)
    expect(body).not.toHaveProperty('webhook_setup')
  })
})

describe('DELETE /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role and deletes nothing', async (role) => {
    callerRole = role
    storedConfig = STORED_CONFIG

    const res = await DELETE()

    expect(res.status).toBe(403)
    expect(configDeletes).toBe(0)
  })

  it('lets an admin reset the configuration', async () => {
    storedConfig = STORED_CONFIG

    const res = await DELETE()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(configDeletes).toBe(1)
  })
})

describe('GET /api/whatsapp/config', () => {
  it('stays readable for a viewer and never returns the token', async () => {
    callerRole = 'viewer'
    storedConfig = STORED_CONFIG

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.connected).toBe(true)
    expect(JSON.stringify(body)).not.toContain('plaintext-token')
    expect(JSON.stringify(body)).not.toContain('enc-token')
  })
})

describe('GET /api/whatsapp/config with the client\'s own Meta app', () => {
  it('reports the App ID, whether a secret is saved, and checks the WABA against that app', async () => {
    storedConfig = { ...STORED_CONFIG, meta_app_id: '123456789' }
    storedSecret = { meta_app_secret: 'enc-secret' }
    meta.getSubscribedApps.mockResolvedValueOnce([
      { whatsapp_business_api_data: { id: '123456789' } },
    ])

    const res = await GET()
    const body = await res.json()

    expect(body.meta_app_id).toBe('123456789')
    expect(body.has_meta_app_secret).toBe(true)
    expect(body.waba_subscription.app_id_match).toBe(true)
    expect(JSON.stringify(body)).not.toContain('enc-secret')
  })

  it('reports no App ID and no secret for an account on the owner app', async () => {
    storedConfig = STORED_CONFIG

    const res = await GET()
    const body = await res.json()

    expect(body.meta_app_id).toBeNull()
    expect(body.has_meta_app_secret).toBe(false)
    expect(secretTableCalls).toBe(0)
  })
})
