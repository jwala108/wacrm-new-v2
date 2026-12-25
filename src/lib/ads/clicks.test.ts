import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, expect, it, vi } from 'vitest'

import { keepAdPictures } from './clicks'

afterEach(() => vi.unstubAllGlobals())

const link = (server: string, file: string) => `https://${server}.fna.fbcdn.net/v/${file}.png?oe=1`

/** One click whose picture cannot be fetched, and one of the same ad that has its copy. */
async function run(copyOf: string) {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unreachable') }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const update = vi.fn(() => ({ eq: async () => ({ error: null }) }))
  const rows = (data: unknown[]) => {
    const q: Record<string, unknown> = { then: (done: (r: unknown) => void) => done({ data, error: null }) }
    for (const name of ['is', 'lt', 'eq', 'not', 'order', 'limit']) q[name] = () => q
    return q
  }
  const db = {
    storage: {},
    from: () => ({
      select: (columns: string) => columns.startsWith('id')
        ? rows([{ id: 'k1', account_id: 'a', clicked_at: '2026-12-25T00:00:00Z', picture_tries: 1, referral: { source_id: '9', image_url: link('isp-one', 'photo') } }])
        : rows([{ picture: '/api/media/copy.png', referral: { source_id: '9', image_url: link('isp-two', copyOf) } }]),
      update,
    }),
  }
  await keepAdPictures(db as unknown as SupabaseClient, Date.now() + 5000)
  return update.mock.calls
}

it('takes the copy of the same picture when its own link cannot be reached', async () => {
  expect(await run('photo')).toEqual([[{ picture: '/api/media/copy.png', picture_tries: 2 }]])
})

it('does not take another picture of the ad', async () => {
  expect(await run('other')).toEqual([[{ picture: null, picture_tries: 2 }]])
})
