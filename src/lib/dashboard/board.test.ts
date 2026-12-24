import { describe, expect, it } from 'vitest'

import {
  boardHealth,
  localDate,
  needsSetup,
  parseRange,
  setupSteps,
  splitDuration,
  type BoardSetup,
  type BoardStatus,
} from './board'

const status = (over: Partial<BoardStatus> = {}): BoardStatus => ({
  whatsapp: { connected: true, messagedFirst: 0 },
  bot: { on: true, lastAt: null, failed: 0, hours: [] },
  meta: { on: true, lastAt: null, failed: 0, days: [] },
  followUps: { on: true, problem: null, sent: 0, left: 0, nextAt: null },
  ...over,
})

const setup = (over: Partial<BoardSetup> = {}): BoardSetup => ({
  whatsappConnected: false,
  hasContacts: false,
  hasApprovedTemplate: false,
  memberCount: 1,
  hasConversations: false,
  ...over,
})

describe('parseRange', () => {
  it('takes only the ranges on offer', () => {
    expect(['1', '30', '365', 'x', null].map(parseRange)).toEqual([1, 30, 7, 7, 7])
  })
})

describe('boardHealth', () => {
  it('is all good while nothing fails, also before Meta has answered', () => {
    const good = { whatsapp: 'good', bot: 'good', meta: 'good', followUps: 'good' }
    expect(boardHealth(status(), undefined)).toEqual(good)
    expect(boardHealth(status(), 'connected')).toEqual(good)
  })

  it('stops follow-ups too when WhatsApp is down', () => {
    for (const phone of ['disconnected', 'unavailable'] as const) {
      expect(boardHealth(status(), phone)).toMatchObject({ whatsapp: 'bad', followUps: 'bad', bot: 'good' })
    }
  })

  it('tells switched off from failing', () => {
    const s = status()
    expect(boardHealth(status({ bot: { ...s.bot, on: false, failed: 2 } }), 'connected').bot).toBe('off')
    expect(boardHealth(status({ bot: { ...s.bot, failed: 2 } }), 'connected').bot).toBe('bad')
    expect(boardHealth(status({ meta: { ...s.meta, failed: 1 } }), 'connected').meta).toBe('bad')
    expect(boardHealth(status({ followUps: { ...s.followUps, problem: 'x' } }), 'connected').followUps).toBe('bad')
  })
})

describe('splitDuration', () => {
  it.each([
    [0.5, 'seconds', 30, 0],
    [9.26, 'minutes', 9.3, 0],
    [59, 'minutes', 59, 0],
    [125, 'hours', 2, 5],
    [1500, 'days', 1, 1],
  ])('%d minutes', (minutes, unit, value, remainder) => {
    expect(splitDuration(minutes)).toEqual({ unit, value, remainder })
  })
})

it('reads the start of a bar as local time', () => {
  expect(localDate('2026-12-24T09:30')).toEqual(new Date(2026, 11, 24, 9, 30))
  expect(localDate('2026-12-24')).toEqual(new Date(2026, 11, 24))
})

it('asks for the setup until the first conversation', () => {
  expect(needsSetup(setup())).toBe(true)
  expect(needsSetup(setup({ hasConversations: true }))).toBe(false)
  expect(setupSteps(setup({ hasContacts: true, memberCount: 2 })).filter((s) => s.done).map((s) => s.id)).toEqual([
    'contacts',
    'teammate',
  ])
})
