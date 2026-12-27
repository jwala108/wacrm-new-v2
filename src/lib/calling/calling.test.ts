import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readRecharge, readRupees, readSettings } from './calls'
import { PROVIDERS, type CallOrder } from './provider'
import { openingLine, sarvam } from './sarvam'

const order: CallOrder = {
  call: 'c', key: 'k', phone: '+919800000001', lead: 'Asha', provider: 'sarvam', agentId: 'a', agentVersion: 2, number: '+918000000001',
  connectionId: 'conn', orgId: 'o/1', workspaceId: 'w', apiKey: 'secret', language: 'hi', business: 'Shree Interiors', opening: 'दो मिनट हैं?', script: 'Ask the budget',
}
afterEach(() => vi.unstubAllGlobals())

describe('what the AI says first', () => {
  it('always names the business, the AI and the recording', () => {
    expect(openingLine(order)).toBe('नमस्ते Asha जी, मैं Shree Interiors की AI असिस्टेंट हूँ। यह कॉल रिकॉर्ड हो रही है। दो मिनट हैं?')
    expect(openingLine({ language: 'en', lead: ' ', business: 'X', opening: '' })).toBe('Hello, I am the AI assistant of X. This call is recorded.')
  })
})

describe('starting a call', () => {
  const answer = (make: () => Response | Promise<never>) => {
    const fetch = vi.fn((...sent: [string, RequestInit]) => (void sent, Promise.resolve(make())))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  it('sends the lead, the script and the address for the result', async () => {
    const fetch = answer(() => Response.json({ attempt_id: 'x1' }))
    expect(await sarvam.start(order, 'Price list', 'https://crm.test/r')).toEqual({ attempt: 'x1' })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toContain('/orgs/o%2F1/workspaces/w/outbounds')
    expect(JSON.parse(init.body as string)).toMatchObject({
      app_config: { app_id: 'a', app_version: 2, agent_variables: { script: 'Ask the budget', knowledge: 'Price list' } },
      user_config: { user_phone_number: '+919800000001' },
      webhook_config: { url: 'https://crm.test/r' },
    })
  })
  it('is sure of a no, and not of silence', async () => {
    answer(() => new Response('bad key', { status: 403 }))
    expect(await sarvam.start(order, '', '')).toEqual({ failure: '403 bad key', sure: true })
    answer(() => new Response('oops', { status: 502 }))
    expect(await sarvam.start(order, '', '')).toMatchObject({ sure: false })
    answer(() => Promise.reject(new Error('timeout')))
    expect(await sarvam.start(order, '', '')).toEqual({ failure: 'timeout', sure: false })
    answer(() => Response.json({}))
    expect(await sarvam.start(order, '', '')).toMatchObject({ sure: false })
  })
})

describe('the result of a call', () => {
  it('keeps what was said and who does not want calls', () => {
    expect(sarvam.readResult({
      status: 'connected', duration: 61.4, interaction_id: 'i1',
      final_agent_variables: { summary: ' Wants a kitchen. ', interest: 'hot', do_not_call: 'Yes' },
      interaction_transcript: [{ role: 'agent', en_text: 'Hello' }, { role: 'user', en_text: 'Hi' }, { role: 'user' }],
    })).toEqual({
      status: 'connected', seconds: 61.4, interaction: 'i1', summary: 'Wants a kitchen.', interest: 'hot', noCalls: true, failure: null,
      transcript: [{ who: 'agent', text: 'Hello' }, { who: 'lead', text: 'Hi' }],
    })
  })
  it('takes only a status it knows', () => {
    expect(sarvam.readResult({ status: 'ringing' })).toBeNull()
    expect(sarvam.readResult(null)).toBeNull()
    expect(sarvam.readResult({ status: 'busy', duration: -1 })).toMatchObject({ status: 'busy', seconds: null, noCalls: false })
  })
})

describe('what people type', () => {
  it('takes money that makes sense', () => {
    expect([100, 99, 500_001, 100.5, '100'].map(readRecharge)).toEqual([100, null, null, null, null])
    expect([7.25, 0.1 + 0.2, 7.255, 0, NaN, '7'].map((x) => readRupees(x, 0.01, 1000))).toEqual([7.25, 0.1 + 0.2, null, null, null, null])
  })
  it('takes only the settings that were sent', () => {
    expect(readSettings({ business: ' X ', call_from: '10:00' })).toEqual({ business: 'X', call_from: '10:00' })
    for (const bad of [null, {}, { call_to: '25:00' }, { language: 'fr' }, { script: 'x'.repeat(8001) }, { opening: 5 }]) expect(readSettings(bad)).toBeNull()
  })
})

describe('who makes the voice', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]))
  const names = new RegExp([...Object.keys(PROVIDERS), 'eleven ?labs'].join('|'), 'i')
  it('is named nowhere that an agency or a client reads', () => {
    const seen = [
      ...files('messages'),
      ...files('src/components'),
      ...files('src/app').filter((f) => !f.includes('/api/admin/calling/platform/')),
      'src/lib/calling/calls.ts',
    ].filter((f) => names.test(readFileSync(f, 'utf8')))
    expect(seen).toEqual([])
  })
})
