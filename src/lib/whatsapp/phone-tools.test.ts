import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MessageTemplate } from '@/types'
import { sendTemplateMessage } from './meta-api'
import { createQr, saveProfile, setBlocked } from './phone-tools'

type Answer = { status?: number; body: unknown }
function meta(...answers: Answer[]) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? 'GET',
      path: String(url).replace(/^https:\/\/[^/]+(\/v[\d.]+)?\//, ''),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    })
    const { status = 200, body } = answers[calls.length - 1]
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }))
  return calls
}
const refused = (code: number): Answer => ({ status: 400, body: { error: { code, message: 'no' } } })
const sent: Answer = { body: { messages: [{ id: 'wamid.1' }] } }
afterEach(() => vi.unstubAllGlobals())

describe('the road of a template', () => {
  const send = (category: MessageTemplate['category'], marketingRoute: boolean) =>
    sendTemplateMessage({
      phoneNumberId: '1', accessToken: 't', to: '919800000001', accountId: 'a', templateName: 'offer', marketingRoute,
      template: { name: 'offer', category, body_text: 'Hi' } as MessageTemplate,
    })

  it('is /messages until the marketing route is on, and always for the rest', async () => {
    const calls = meta(sent, sent, sent)
    await send('Marketing', false)
    await send('Utility', true)
    await send('Marketing', true)
    expect(calls.map((c) => c.path)).toEqual(['1/messages', '1/messages', '1/marketing_messages'])
  })

  it('changes when Meta refuses the road, both ways', async () => {
    const calls = meta(refused(134102), sent, refused(131063), sent)
    await send('Marketing', true)
    await send('Marketing', false)
    expect(calls.map((c) => c.path)).toEqual(['1/marketing_messages', '1/messages', '1/messages', '1/marketing_messages'])
  })

  it('never sends twice when the message itself was refused', async () => {
    const calls = meta(refused(131049))
    await expect(send('Marketing', true)).rejects.toThrow('no')
    expect(calls).toHaveLength(1)
  })
})

describe('setBlocked', () => {
  it('fails when Meta says 200 but could not block the person', async () => {
    meta({ body: { block_users: { failed_users: [{ input: '91', errors: [{ code: 131047, message: 'Not in 24 hours' }] }] } } })
    await expect(setBlocked('t', '1', '919800000001', true)).rejects.toThrow('Not in 24 hours')
  })
  it('names people without a number by their WhatsApp id', async () => {
    const calls = meta({ body: {} })
    await setBlocked('t', '1', 'IN.13491208655302741918', false)
    expect(calls[0]).toMatchObject({ method: 'DELETE', body: { block_users: [{ user_id: 'IN.13491208655302741918' }] } })
  })
})

it('saveProfile keeps the second website and leaves out what was not changed', async () => {
  const calls = meta({ body: { success: true } })
  await saveProfile('t', '1', { website: 'https://a.in' }, ['https://b.in'])
  expect(calls[0].body).toEqual({ messaging_product: 'whatsapp', websites: ['https://a.in', 'https://b.in'] })
})

it('createQr takes the code back when its picture cannot be read', async () => {
  const calls = meta(
    { body: { code: 'QR1', deep_link_url: 'https://wa.me/message/QR1', qr_image_url: 'https://cdn.example/x.svg' } },
    { status: 404, body: 'gone' },
    { body: { success: true } },
  )
  await expect(createQr('t', '1', 'Hi')).rejects.toThrow('No QR picture')
  expect(calls[2]).toMatchObject({ method: 'DELETE', path: '1/message_qrdls/QR1' })
})
