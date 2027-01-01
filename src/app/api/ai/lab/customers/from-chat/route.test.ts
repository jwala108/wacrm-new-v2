import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ sees: false, made: vi.fn(async () => 'A buyer') }))
const chats = (found: boolean) => ({ from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: found ? { id: 'c', contact: null } : null, error: null }) }; return q } })
vi.mock('@/lib/auth/account', async (original) => ({ ...(await original<object>()), requireRole: async () => ({ userId: 'u', accountId: 'a', role: 'admin', supabase: chats(h.sees) }) }))
// The server's key finds every chat.
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => chats(true) }))
vi.mock('@/lib/rate-limit', async (original) => ({ ...(await original<object>()), checkRateLimit: async () => ({ success: true }) }))
vi.mock('@/lib/billing/stopped', () => ({ stoppedByLimit: async () => new Set(), unpaidFor: async () => false }))
vi.mock('@/lib/lab/run', () => ({ judgeConfig: async () => ({}) }))
vi.mock('@/lib/lab/write', () => ({ customerFromChat: h.made, CustomerError: class extends Error {} }))

import { POST } from './route'

const ask = () => POST(new Request('https://crm.test', { method: 'POST', body: JSON.stringify({ conversation_id: '00000000-0000-4000-8000-000000000001' }) }))

it('makes a customer only of a chat the person may see', async () => {
  expect((await ask()).status).toBe(404)
  expect(h.made).not.toHaveBeenCalled()
  h.sees = true
  expect((await ask()).status).toBe(200)
})
