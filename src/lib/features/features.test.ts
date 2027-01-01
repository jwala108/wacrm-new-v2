import { describe, expect, it } from 'vitest';

import en from '../../../messages/en.json';
import { featureOfApi } from './api';
import { withNames, readLabels, type Dictionary } from './names';
import { ALL_PARTS, FEATURES, PART_AREAS } from './registry';
import { readSetup } from './setup';
import { closedParts, hrefClosed, pageClosed, EMPTY_VIEW, usableFeatures, type RawView } from './view';

const raw: RawView = {
  labels: {},
  features: { ads: 'off', drip: 'hidden', date_messages: 'hidden' },
  hidden: { agency: ['settings.whatsapp'], agent: ['menu.ai', 'lead.score'], 'u-1': ['lead.tags'] },
};
const as = (role: 'owner' | 'admin' | 'agent', userId = 'u-2', visiting = false) => closedParts(raw, { role, userId, visiting });

describe('what a person sees', () => {
  it('gives the owner all but what the agency keeps', () => {
    const closed = as('owner');
    expect(closed.get('ads.reports')).toBe('off');
    expect(closed.get('campaigns.drip')).toBe('agency');
    expect(closed.get('settings.whatsapp')).toBe('agency');
    expect(closed.has('menu.ai')).toBe(false);
    expect(closed.has('menu.ads')).toBe(false); // landing pages are still there
  });
  it('uses the role, or the member’s own list instead of it', () => {
    expect(as('agent').get('menu.ai')).toBe('owner');
    expect(as('agent', 'u-1').has('menu.ai')).toBe(false);
    expect(as('agent', 'u-1').get('lead.tags')).toBe('owner');
    expect(as('admin').has('menu.ai')).toBe(false);
  });
  it('shows a visiting agency what it hides, but not what is off', () => {
    const closed = as('admin', 'x', true);
    expect(closed.has('settings.whatsapp')).toBe(false);
    expect(closed.has('campaigns.drip')).toBe(false);
    expect(closed.get('ads.now')).toBe('off');
    expect(usableFeatures(raw, { role: 'admin', userId: 'x', visiting: true }).has('ad_rules')).toBe(false);
  });
  it('shuts pages by address too', () => {
    const closed = as('agent');
    expect(pageClosed(closed, '/flows/1')).toBe('owner'); // under the AI menu
    expect(pageClosed(closed, '/ads')).toBe('off');
    expect(pageClosed(closed, '/ads/landing-pages')).toBeNull();
    expect(pageClosed(closed, '/dashboard')).toBeNull();
    expect(hrefClosed(closed, '/settings?tab=whatsapp')).toBe(true);
    expect(hrefClosed(closed, '/settings?tab=stages')).toBe(false);
  });
});

describe('own names', () => {
  const dict: Dictionary = {
    Sidebar: { contacts: 'Contacts' },
    A: {
      many: '{count, plural, one {# lead} other {# leads}} of {lead}',
      rich: '<lead>New lead</lead>: contact them',
      meta: 'Lead forms, Contact support',
    },
    Agency: { x: 'leads' },
  };
  it('changes the words and nothing else', () => {
    const out = withNames(dict, { lead: { one: 'Patient', many: 'Patients' } }, 'en') as typeof dict & { A: Record<string, string> };
    expect(out).toEqual({
      Sidebar: { contacts: 'Patients' },
      A: {
        many: '{count, plural, one {# patient} other {# patients}} of {lead}',
        rich: '<lead>New patient</lead>: patient them',
        meta: 'Lead forms, Contact support',
      },
      Agency: { x: 'leads' },
    });
  });
  it('leaves the dictionary alone without names', () => expect(withNames(dict, {}, 'en')).toBe(dict));
  it('saves only known, short names', () =>
    expect(readLabels({ lead: { one: ' P ', many: '' }, inbox: { one: 'Chats', many: 'x' }, deal: { one: ' ' }, x: { one: 'y' } }))
      .toEqual({ lead: { one: 'P' }, inbox: { one: 'Chats' } }));
});

describe('the lists', () => {
  it('has a name for every part, place and feature', () => {
    const { Parts, Features } = en as unknown as { Parts: { areas: object; names: Record<string, object> }; Features: { names: object } };
    expect(Object.keys(Parts.areas).sort()).toEqual([...PART_AREAS].sort());
    expect(Object.entries(Parts.names).flatMap(([a, v]) => Object.keys(v).map((k) => `${a}.${k}`)).sort()).toEqual([...ALL_PARTS].sort());
    expect(Object.keys(Features.names).sort()).toEqual([...FEATURES].sort());
  });
  it('takes only what an agency may decide', () => {
    expect(readSetup({ features: { drip: 'off', ads: 'on', nope: 'off' }, hidden: ['menu.ads', 'menu.inbox', 'x'], labels: null }))
      .toEqual({ features: { drip: 'off' }, hidden: ['menu.ads'], labels: {} });
    expect(readSetup({ features: {} })).toBeNull();
  });
});

describe('limits of the platform and features shut for one member', () => {
  const agent = { role: 'agent', userId: 'u1', visiting: false } as const;
  const agency = { role: 'owner', userId: 'a1', visiting: true } as const;

  it('hides from the visiting agency what the platform hid, not what it hid itself', () => {
    const raw = { ...EMPTY_VIEW, features: { flows: 'hidden', date_messages: 'hidden', drip: 'hidden' } as const };
    expect(closedParts(raw, agency).has('ai.flows')).toBe(false);
    const limited = closedParts({ ...raw, limits: { flows: 'hidden' } }, agency);
    expect([limited.has('ai.flows'), limited.has('campaigns.drip')]).toEqual([true, false]);
  });

  it('shuts a feature for the one member, its parts below it too', () => {
    const closed = closedParts({ ...EMPTY_VIEW, blocked: ['flows', 'ads'] }, agent);
    expect([closed.get('ai.flows'), closed.get('ads.reports'), closed.has('campaigns.drip')]).toEqual(['owner', 'owner', false]);
  });

  it('knows the feature behind an address', () => {
    expect(featureOfApi('/api/ads/report')).toBe('ad_reports');
    expect(featureOfApi('/api/flows/1/activate')).toBe('flows');
    expect(featureOfApi('/api/automations/engine')).toBeNull();
    expect(featureOfApi('/api/flowstone')).toBeNull();
  });
});
