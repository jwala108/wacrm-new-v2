import { describe, expect, it } from 'vitest';

import { clientProblems, stateOf, type HealthInput } from './client-health';

const good: HealthInput = {
  blockedSince: null,
  lastLoginAt: '2026-12-01T00:00:00Z',
  features: {},
  health: {
    whatsapp: { status: 'connected', alert: null, since: null, detail: null, error: null, ownApp: false },
    ai: { on: true, replies: 3 },
    pages: [],
    adAccount: null,
    googleAds: false,
    events: null,
    store: null,
  },
};
const keys = (input: HealthInput) => clientProblems(input).map((p) => p.key);

describe('clientProblems', () => {
  it('finds nothing wrong with a client that works', () => {
    expect(clientProblems(good)).toEqual([]);
    expect(stateOf([])).toBe('good');
  });

  it('says only that a blocked client is blocked', () => {
    expect(keys({ ...good, blockedSince: '2026-12-02T00:00:00Z', lastLoginAt: null })).toEqual(['blocked']);
  });

  it('puts what stopped before what was never set up', () => {
    const found = clientProblems({
      ...good,
      lastLoginAt: null,
      health: {
        ...good.health,
        ai: null,
        whatsapp: { ...good.health.whatsapp!, alert: 'payment', since: '2026-12-31T14:10:00Z' },
        pages: [{ name: 'Shop', instagram: null, leads: 'no access', since: null, messages: null, comments: 'no access' }],
        events: { on: true, failed: true, error: 'bad token', at: '2026-12-30T00:00:00Z' },
      },
    });
    expect(found.map((p) => p.key)).toEqual(['whatsappStopped', 'pageLeads', 'pageComments', 'events', 'aiOff', 'neverSignedIn']);
    expect(found[0]).toMatchObject({ reason: 'payment', since: '2026-12-31T14:10:00Z', fix: '/settings?tab=whatsapp' });
    expect(stateOf(found)).toBe('stopped');
  });

  it('counts a WhatsApp that was never connected as set-up', () => {
    const found = clientProblems({ ...good, health: { ...good.health, whatsapp: null } });
    expect(found.map((p) => p.key)).toEqual(['whatsappOff']);
    expect(stateOf(found)).toBe('setup');
  });

  it('does not count what is switched off, also under its parent', () => {
    expect(
      keys({
        ...good,
        features: { ai_replies: 'off', lead_forms: 'off', capi: 'off', store: 'off', comments: 'hidden' },
        health: {
          ...good.health,
          ai: null,
          pages: [{ name: 'Shop', instagram: null, leads: 'x', since: null, messages: null, comments: 'x' }],
          events: { on: true, failed: true, error: 'x', at: null },
          store: { on: true, problem: 'x' },
        },
      }),
    ).toEqual(['pageComments']);
  });
});
