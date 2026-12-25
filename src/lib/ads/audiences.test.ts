import { afterEach, describe, expect, it, vi } from 'vitest'

import { dueTonight, hashPhone, replacePeople } from './audiences'

afterEach(() => vi.unstubAllGlobals())

function metaCalls() {
  const calls: { session: Record<string, unknown>; payload: { data: string[][] } }[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = init.body as URLSearchParams
    calls.push({ session: JSON.parse(body.get('session')!), payload: JSON.parse(body.get('payload')!) })
    return new Response('{}')
  }))
  return calls
}

describe('replacePeople', () => {
  it('sends scrambled numbers in one session of numbered parts', async () => {
    const calls = metaCalls()
    await replacePeople('t', '6', Array.from({ length: 10_001 }, (_, i) => String(919800000000 + i)))
    expect(calls.map((c) => [c.session.batch_seq, c.session.last_batch_flag, c.payload.data.length])).toEqual([[1, false, 10_000], [2, true, 1]])
    expect(calls[0].session.session_id).toBe(calls[1].session.session_id)
    expect(calls[0].payload.data[0]).toEqual([hashPhone('919800000000')])
    expect(JSON.stringify(calls[0].payload)).not.toContain('919800000000')
  })
  it('empties the list when nobody is left', async () => {
    const calls = metaCalls()
    await replacePeople('t', '6', [])
    expect(calls[0].payload.data).toEqual([[hashPhone('0')]])
  })
})

it('dueTonight: once a day, from 2:00 in the zone of the ad account', () => {
  const at = (time: string) => Date.parse(`${time}+05:30`)
  const sent = '2026-12-24T15:00:00+05:30'
  const due = (now: string) => dueTonight(sent, at(now), 'Asia/Kolkata')
  expect(due('2026-12-24T23:59:00')).toBe(false)
  expect(due('2026-12-25T01:59:00')).toBe(false)
  expect(due('2026-12-25T02:07:00')).toBe(true)
  expect(dueTonight(null, 0, 'Asia/Kolkata')).toBe(true)
})
