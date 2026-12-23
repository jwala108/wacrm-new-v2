import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { currentReplyCount, isPast, pauseForTeamReply, takeBackIfQuiet } from './pause'

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

interface Call {
  table: string
  update?: Record<string, unknown>
  filters: unknown[][]
}

/** Answers every query on a table with the next result queued for it. */
function fakeDb(results: Record<string, unknown[]>) {
  const calls: Call[] = []
  const db = {
    from: (table: string) => {
      const call: Call = { table, filters: [] }
      calls.push(call)
      const settle = () => Promise.resolve({ data: results[table]?.shift() ?? null, error: null })
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (values: Record<string, unknown>) => {
          call.update = values
          return chain
        },
        order: () => chain,
        limit: settle,
        maybeSingle: settle,
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
          settle().then(ok, fail),
      }
      for (const op of ['eq', 'neq', 'is', 'not']) {
        chain[op] = (...args: unknown[]) => {
          call.filters.push([op, ...args])
          return chain
        }
      }
      return chain
    },
  }
  return { db: db as unknown as SupabaseClient, calls }
}

beforeEach(() => vi.restoreAllMocks())

describe('isPast', () => {
  it('compares with the hours, and 0 hours means never', () => {
    expect(isPast(hoursAgo(25), 24)).toBe(true)
    expect(isPast(hoursAgo(23), 24)).toBe(false)
    expect(isPast(hoursAgo(9999), 0)).toBe(false)
    expect(isPast(null, 24)).toBe(false)
  })
})

describe('pauseForTeamReply', () => {
  it('pauses the chat, but not one that is assigned to someone', async () => {
    const { db, calls } = fakeDb({ ai_configs: [{ is_active: true, auto_reply_enabled: true }] })
    await pauseForTeamReply(db, 'acct', 'conv')
    expect(calls[1].update).toEqual({ ai_autoreply_disabled: true })
    expect(calls[1].filters).toContainEqual(['is', 'assigned_agent_id', null])
    expect(calls[1].filters).toContainEqual(['eq', 'account_id', 'acct'])
  })

  it('does nothing while the agent does not answer customers', async () => {
    const { db, calls } = fakeDb({ ai_configs: [{ is_active: true, auto_reply_enabled: false }] })
    await pauseForTeamReply(db, 'acct', 'conv')
    expect(calls).toHaveLength(1)
  })
})

describe('takeBackIfQuiet', () => {
  it('waits for the hours since the pause', async () => {
    const { db, calls } = fakeDb({})
    expect(await takeBackIfQuiet(db, 'conv', hoursAgo(2), 24)).toBe(false)
    expect(await takeBackIfQuiet(db, 'conv', hoursAgo(900), 0)).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('counts from the last message of the team', async () => {
    const { db, calls } = fakeDb({ messages: [[{ created_at: hoursAgo(3) }]] })
    expect(await takeBackIfQuiet(db, 'conv', hoursAgo(48), 24)).toBe(false)
    expect(calls.some((c) => c.update)).toBe(false)
  })

  it('takes the chat back like the Resume button', async () => {
    const pausedAt = hoursAgo(48)
    const { db, calls } = fakeDb({
      messages: [[{ created_at: hoursAgo(30) }]],
      conversations: [[{ id: 'conv' }]],
    })
    expect(await takeBackIfQuiet(db, 'conv', pausedAt, 24)).toBe(true)
    expect(calls[1].update).toEqual({
      ai_autoreply_disabled: false,
      assigned_agent_id: null,
      ai_reply_count: 0,
      ai_handoff_summary: null,
    })
    expect(calls[1].filters).toContainEqual(['eq', 'ai_paused_at', pausedAt])
  })

  it('still answers when another message took it back first', async () => {
    const free = { assigned_agent_id: null, ai_autoreply_disabled: false }
    const won = fakeDb({ messages: [[]], conversations: [[], free] })
    expect(await takeBackIfQuiet(won.db, 'conv', hoursAgo(48), 24)).toBe(true)
    const taken = fakeDb({
      messages: [[]],
      conversations: [[], { ...free, assigned_agent_id: 'agent' }],
    })
    expect(await takeBackIfQuiet(taken.db, 'conv', hoursAgo(48), 24)).toBe(false)
  })
})

describe('currentReplyCount', () => {
  it('starts again after the hours without an agent reply', async () => {
    const { db, calls } = fakeDb({ messages: [[{ created_at: hoursAgo(25) }]] })
    expect(await currentReplyCount(db, 'conv', 20, 24)).toBe(0)
    expect(calls[1].update).toEqual({ ai_reply_count: 0 })
  })

  it('keeps counting in a chat that is going on, or when set to never', async () => {
    const { db, calls } = fakeDb({ messages: [[{ created_at: hoursAgo(1) }]] })
    expect(await currentReplyCount(db, 'conv', 7, 24)).toBe(7)
    expect(await currentReplyCount(db, 'conv', 7, 0)).toBe(7)
    expect(calls).toHaveLength(1)
  })
})
