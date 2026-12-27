import { afterEach, expect, it, vi } from 'vitest'

import { exchangeSignupCode, signupSetup } from './embedded-signup'
import { readSignupMessage } from './signup-message'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('is there only when all three settings are', () => {
  vi.stubEnv('META_APP_ID', '1')
  vi.stubEnv('META_APP_SECRET', 'first,second')
  expect(signupSetup()).toBeNull()
  vi.stubEnv('META_SIGNUP_CONFIG_ID', '2')
  expect(signupSetup()).toMatchObject({ appId: '1', configId: '2' })
})

it('changes the code for a token with the first secret', async () => {
  vi.stubEnv('META_APP_ID', '1')
  vi.stubEnv('META_APP_SECRET', 'first,second')
  const fetch = vi.fn(async (_url: string) => Response.json({ access_token: 'token' }))
  vi.stubGlobal('fetch', fetch)
  expect(await exchangeSignupCode('a&b')).toBe('token')
  expect(fetch.mock.calls[0][0]).toMatch(/\/oauth\/access_token\?client_id=1&client_secret=first&code=a%26b$/)
})

it('reads only a finished signup that comes from Meta', () => {
  const message = (event: string) =>
    JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data: { phone_number_id: '10', waba_id: '20' } })
  expect(readSignupMessage('https://www.facebook.com', message('FINISH'))).toEqual({ phoneNumberId: '10', wabaId: '20' })
  expect(readSignupMessage('https://www.facebook.com', message('CANCEL'))).toBeNull()
  expect(readSignupMessage('https://evilfacebook.com', message('FINISH'))).toBeNull()
  expect(readSignupMessage('https://www.facebook.com', 'not json')).toBeNull()
})
