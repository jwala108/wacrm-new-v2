import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; account_id: string; status: string; run_at: string }

const h = vi.hoisted(() => ({
  pending: [] as Row[],
  blocked: new Set<string>(),
  claimPendingExecution: vi.fn(),
  resumePendingExecution: vi.fn(),
}))

// Minimal PostgREST chain over `h.pending` for the due-rows query:
// select().eq().lte()[.not()].order().limit()
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      if (table !== 'automation_pending_executions') throw new Error(`unexpected table: ${table}`)
      let excluded: string[] = []
      const chain = {
        select: () => chain,
        eq: () => chain,
        lte: () => chain,
        order: () => chain,
        not: (column: string, op: string, value: string) => {
          expect([column, op]).toEqual(['account_id', 'in'])
          excluded = value.replace(/^\(|\)$/g, '').split(',')
          return chain
        },
        limit: (n: number) =>
          Promise.resolve({
            data: h.pending
              .filter((r) => r.status === 'pending' && !excluded.includes(r.account_id))
              .sort((a, b) => a.run_at.localeCompare(b.run_at))
              .slice(0, n),
            error: null,
          }),
      }
      return chain
    },
  }),
}))

vi.mock('@/lib/automations/engine', () => ({
  expireAwaitingReplies: async () => 0,
  requeueStalledExecutions: async () => 0,
  claimPendingExecution: h.claimPendingExecution,
  resumePendingExecution: h.resumePendingExecution,
}))

vi.mock('@/lib/automations/events', () => ({
  queueTimeBasedRuns: async () => 0,
  runAutomationEvents: async () => 0,
}))

vi.mock('@/lib/admin/account-blocked', () => ({
  blockedAccountIds: async (_db: unknown, ids: string[]) =>
    new Set(ids.filter((id) => h.blocked.has(id))),
}))

import { GET } from './route'

function call() {
  return GET(
    new Request('http://localhost/api/automations/cron', {
      headers: { 'x-cron-secret': 'cron-secret' },
    }),
  )
}

function rows(count: number, accountId: string, minute: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${accountId}-${i}`,
    account_id: accountId,
    status: 'pending',
    run_at: `2026-12-22T00:${String(minute).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`,
  }))
}

const resumedIds = () =>
  h.resumePendingExecution.mock.calls.map((c) => (c[0] as { id: string }).id)

beforeEach(() => {
  process.env.AUTOMATION_CRON_SECRET = 'cron-secret'
  h.pending = []
  h.blocked = new Set()
  h.claimPendingExecution.mockReset().mockResolvedValue(true)
  h.resumePendingExecution.mockReset().mockResolvedValue(undefined)
})

describe('GET /api/automations/cron', () => {
  it("never claims or resumes a blocked account's executions", async () => {
    h.blocked = new Set(['acc-blocked'])
    h.pending = [...rows(2, 'acc-blocked', 0), ...rows(2, 'acc-open', 1)]

    const res = await call()

    expect((await res.json()).processed).toBe(2)
    expect(resumedIds()).toEqual(['acc-open-0', 'acc-open-1'])
    const claimed = h.claimPendingExecution.mock.calls.map((c) => c[0])
    expect(claimed).toEqual(['acc-open-0', 'acc-open-1'])
  })

  it("is not starved by a full batch of a blocked account's executions", async () => {
    h.blocked = new Set(['acc-blocked'])
    h.pending = [...rows(60, 'acc-blocked', 0), ...rows(3, 'acc-open', 5)]

    const res = await call()

    expect((await res.json()).processed).toBe(3)
    expect(resumedIds()).toEqual(['acc-open-0', 'acc-open-1', 'acc-open-2'])
  })

  it('runs everything when no account is blocked', async () => {
    h.pending = [...rows(2, 'acc-a', 0), ...rows(1, 'acc-b', 1)]

    const res = await call()

    expect((await res.json()).processed).toBe(3)
  })
})
