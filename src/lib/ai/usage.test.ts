import { describe, it, expect, vi } from 'vitest'
import { logAiUsage } from './usage'
import type { SupabaseClient } from '@supabase/supabase-js'

function fakeDb() {
  const insert = vi.fn().mockResolvedValue({ error: null })
  const db = { from: vi.fn(() => ({ insert })) }
  return { db: db as unknown as SupabaseClient, insert, from: db.from }
}

describe('logAiUsage', () => {
  it('inserts a row mapping normalized usage to the log columns', async () => {
    const { db, insert, from } = fakeDb()
    await logAiUsage(db, {
      accountId: 'acct-1',
      conversationId: 'conv-1',
      mode: 'auto_reply',
      config: { provider: 'anthropic', model: 'claude-x' },
      usage: { promptTokens: 30, completionTokens: 6, totalTokens: 36 },
    })
    expect(from).toHaveBeenCalledWith('ai_usage_log')
    expect(insert).toHaveBeenCalledWith({
      account_id: 'acct-1',
      conversation_id: 'conv-1',
      mode: 'auto_reply',
      provider: 'anthropic',
      model: 'claude-x',
      prompt_tokens: 30,
      completion_tokens: 6,
      total_tokens: 36,
      cost_inr: null,
      cost_told: false,
    })
  })

  it('still counts what a chat cost that was deleted meanwhile', async () => {
    const { db, insert } = fakeDb()
    insert.mockResolvedValueOnce({ error: { code: '23503' } })
    await logAiUsage(db, {
      accountId: 'acct-1', conversationId: 'gone', mode: 'draft', config: { provider: 'openai', model: 'm' },
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    })
    expect(insert.mock.calls.map(([row]) => row.conversation_id)).toEqual(['gone', null])
  })

  it('bills a model of the platform by its rate, under its own name', async () => {
    const { db, insert } = fakeDb()
    const sold = { id: 'm1', name: 'Swift', agencyId: 'ag', billed: true, price: { read: 100, wrote: 400 }, cost: { read: 40, wrote: 200 } }
    await logAiUsage(db, {
      accountId: 'acct-1', conversationId: null, mode: 'exam', config: { provider: 'openai', model: 'gpt-secret', sold },
      // 200 tokens of thinking are only in the total.
      usage: { promptTokens: 1000, completionTokens: 300, totalTokens: 1500 },
    })
    const row = insert.mock.calls[0][0]
    expect(row).toMatchObject({ provider: 'platform', model: 'Swift', model_id: 'm1', agency_id: 'ag', billed: true })
    expect(row.cost_inr).toBeCloseTo(0.3)
    expect(row.own_cost).toBeCloseTo(0.14)
    expect(JSON.stringify(row)).not.toContain('secret')
  })

  it('is a no-op when the provider reported no usage', async () => {
    const { db, from } = fakeDb()
    await logAiUsage(db, {
      accountId: 'acct-1',
      conversationId: null,
      mode: 'draft',
      config: { provider: 'openai', model: 'gpt-x' },
      usage: null,
    })
    expect(from).not.toHaveBeenCalled()
  })

  it('never throws when the insert errors', async () => {
    const insert = vi.fn().mockResolvedValue({ error: { message: 'boom' } })
    const db = { from: vi.fn(() => ({ insert })) } as unknown as SupabaseClient
    await expect(
      logAiUsage(db, {
        accountId: 'acct-1',
        conversationId: 'conv-1',
        mode: 'draft',
        config: { provider: 'openai', model: 'gpt-x' },
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      }),
    ).resolves.toBeUndefined()
  })
})
