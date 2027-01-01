import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ blocked: '', bill: vi.fn(), asked: [] as string[] }))
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<object>()),
  requireRole: async () => ({
    userId: 'u', accountId: 'a', role: 'admin',
    supabase: {
      rpc: async (_: string, { p_feature }: { p_feature: string }) => { h.asked.push(p_feature); return { data: p_feature === h.blocked, error: null } },
      from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id: 'o' }, error: null }) }; return q },
    },
  }),
}))
vi.mock('@/lib/rate-limit', async (original) => ({ ...(await original<object>()), checkRateLimit: async () => ({ success: true }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: () => ({ update: () => ({ eq: async () => ({ error: null }) }), insert: async () => ({ error: null }) }) }) }))
vi.mock('@/lib/store/orders', () => ({ sendBill: h.bill }))
vi.mock('@/lib/store/sends', () => ({ runSends: vi.fn() }))
vi.mock('@/lib/store/chat-file', () => ({}))
vi.mock('@/lib/store/links', () => ({}))

import { POST } from './route'

const send = (body: object) =>
  POST(new Request('https://crm.test', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) })

beforeEach(() => { h.blocked = ''; h.bill.mockClear() })

it('lets nobody at the money or the papers of an order who is kept from them', async () => {
  h.blocked = 'store_payments'
  for (const what of ['bill', 'cancel_bill', 'check_bill', 'payment', 'undo_payment', 'refund']) expect((await send({ do: what })).status, what).toBe(403)
  expect(h.bill).not.toHaveBeenCalled()
  expect((await send({ do: 'checked' })).status).toBe(200)
  h.blocked = 'store_documents'
  for (const what of ['ask_documents', 'document_link', 'add_document', 'remove_document', 'chat_file', 'delete_files']) expect((await send({ do: what })).status, what).toBe(403)
  expect((await send({ do: 'bill' })).status).toBe(200)
})
