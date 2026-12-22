import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createFakeDb, type FakeTables } from '@/lib/flows/fake-db.test-helper'
import { blockedAccountIds, isAccountBlocked } from './account-blocked'

let tables: FakeTables
let errorLog: ReturnType<typeof vi.spyOn>

function db(failing: string[] = []): SupabaseClient {
  return createFakeDb(tables, new Set(failing)) as unknown as SupabaseClient
}

beforeEach(() => {
  tables = {
    accounts: [
      { id: 'acc-open', disabled_at: null },
      { id: 'acc-blocked', disabled_at: '2026-12-22T10:00:00.000Z' },
      { id: 'acc-blocked-2', disabled_at: '2026-12-21T10:00:00.000Z' },
    ],
  }
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errorLog.mockRestore()
})

describe('isAccountBlocked', () => {
  it('is true for an account with disabled_at set', async () => {
    expect(await isAccountBlocked(db(), 'acc-blocked')).toBe(true)
  })

  it('is false for an account without disabled_at', async () => {
    expect(await isAccountBlocked(db(), 'acc-open')).toBe(false)
  })

  it('is false for an unknown account', async () => {
    expect(await isAccountBlocked(db(), 'acc-missing')).toBe(false)
  })

  it('fails open on a read error and logs only the message', async () => {
    expect(await isAccountBlocked(db(['accounts']), 'acc-blocked')).toBe(false)
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(errorLog.mock.calls[0].join(' ')).toContain('accounts unavailable')
  })

  it('fails open when the client throws', async () => {
    const throwing = {
      from: () => {
        throw new Error('socket hang up')
      },
    } as unknown as SupabaseClient
    expect(await isAccountBlocked(throwing, 'acc-blocked')).toBe(false)
    expect(errorLog.mock.calls[0].join(' ')).toContain('socket hang up')
  })
})

describe('blockedAccountIds', () => {
  it('returns only the blocked ids among those asked about', async () => {
    const result = await blockedAccountIds(db(), [
      'acc-open',
      'acc-blocked',
      'acc-blocked',
      'acc-missing',
    ])
    expect(result).toEqual(new Set(['acc-blocked']))
  })

  it('returns an empty set for an empty list without querying', async () => {
    const from = vi.fn()
    const result = await blockedAccountIds({ from } as unknown as SupabaseClient, [])
    expect(result).toEqual(new Set())
    expect(from).not.toHaveBeenCalled()
  })

  it('fails open on a read error and logs only the message', async () => {
    const result = await blockedAccountIds(db(['accounts']), ['acc-blocked', 'acc-blocked-2'])
    expect(result).toEqual(new Set())
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(errorLog.mock.calls[0].join(' ')).toContain('accounts unavailable')
  })
})
