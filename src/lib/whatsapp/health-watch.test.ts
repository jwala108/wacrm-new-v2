import { describe, expect, it } from 'vitest'

import { nextHealth, reasonFromError, reasonFromHealth, type HealthState, type StopReason } from './health-watch'
import { MetaApiError } from './meta-api'

const NEW: HealthState = { health_seen: null, health_seen_at: null, health_told: null, health_told_at: null }

/** A look every 5 minutes; what was said, and at which look. */
function run(looks: (StopReason | null)[], state = NEW) {
  const said: [number, string][] = []
  looks.forEach((reason, i) => {
    const step = nextHealth(state, reason, i * 5 * 60_000)
    state = step.state
    if (step.say) said.push([i, step.say])
  })
  return said
}

describe('nextHealth', () => {
  it('says nothing while it works', () => expect(run([null, null, null])).toEqual([]))
  it('gives back only what is written', () => {
    const row = { ...NEW, access_token: 'x' }
    expect(Object.keys(nextHealth(row, null, 0).state).sort()).toEqual(Object.keys(NEW).sort())
  })
  it('passes over one bad look', () => expect(run([null, 'token', null, null])).toEqual([]))
  it('tells once, and once when it is back', () =>
    expect(run([null, 'token', 'token', 'token', 'token', null, null, null])).toEqual([[2, 'token'], [6, 'back']]))
  it('passes over one good look while it is broken', () =>
    expect(run(['token', 'token', null, 'token', 'token', 'token'])).toEqual([[1, 'token']]))
  it('waits 15 minutes for Meta itself', () =>
    expect(run(['unreachable', 'unreachable', 'unreachable', 'unreachable'])).toEqual([[3, 'unreachable']]))
  it('tells about another reason', () =>
    expect(run(['token', 'token', 'payment', 'payment'])).toEqual([[1, 'token'], [3, 'payment']]))
  it('reminds once a day', () =>
    expect(run(Array(600).fill('blocked')).map(([i]) => i)).toEqual([1, 289, 577]))
})

describe('reasonFromError', () => {
  const of = (code: number | null, httpStatus = 400, subcode?: number, type?: string) =>
    reasonFromError(new MetaApiError('m', { code, httpStatus, subcode, type }))?.reason
  it('reads what Meta answers', () => {
    expect(of(190, 401)).toBe('token')
    expect(of(200, 403)).toBe('access')
    expect(of(100, 400, 33)).toBe('access')
    expect(of(131031)).toBe('blocked')
    expect(of(2, 500)).toBe('unreachable')
    expect(reasonFromError(new TypeError('fetch failed'))?.reason).toBe('unreachable')
  })
  it('does not call these a stop', () => {
    expect(of(4, 429)).toBeUndefined()
    expect(of(100)).toBeUndefined()
  })
})

describe('reasonFromHealth', () => {
  it('works when limited, or when only calls are blocked', () => {
    expect(reasonFromHealth({ can_send_message: 'LIMITED', entities: [{ entity_type: 'BUSINESS', can_send_message: 'LIMITED' }] })).toEqual({ reason: null })
    expect(reasonFromHealth({ can_send_message: 'BLOCKED', entities: [{ entity_type: 'PHONE_NUMBER', can_send_message: 'AVAILABLE', errors: [{ error_code: 138024 }] }] })).toEqual({ reason: null })
  })
  it('tells payment from a block, with Meta\'s words', () => {
    const blocked = (error_code: number, error_description: string) =>
      reasonFromHealth({ entities: [{ entity_type: 'WABA', can_send_message: 'BLOCKED', errors: [{ error_code, error_description, possible_solution: 'Do this.' }] }] })
    expect(blocked(141006, 'There is an error with the payment method.')).toEqual({ reason: 'payment', detail: 'There is an error with the payment method. Do this.' })
    expect(blocked(141000, 'Banned.')).toEqual({ reason: 'blocked', detail: 'Banned. Do this.' })
  })
})
