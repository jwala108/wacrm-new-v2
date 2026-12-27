import { describe, expect, it } from 'vitest';

import { ACCOUNT_VIEWS, LEFT_SETTINGS, pickView, resolveSection, STAGE_VIEWS } from './settings-sections';

describe('resolveSection', () => {
  it.each([
    ['profile', 'account', 'profile'],
    ['security', 'account', 'security'],
    ['appearance', 'account', 'appearance'],
    ['inbox', 'account', 'business'],
    ['deals', 'account', 'business'],
    ['fields', 'stages', 'tags'],
    ['tags', 'stages', 'tags'],
    ['custom-fields', 'stages', 'fields'],
    ['conversions', 'stages', 'stages'],
  ])('keeps the old link %s working', (tab, section, view) => {
    expect(resolveSection(tab)).toEqual({ section, view });
  });

  it.each(['overview', 'account', 'members', 'stages', 'billing', 'whatsapp', 'meta-pages', 'ad-events', 'api'])('opens %s', (tab) => {
    expect(resolveSection(tab)).toEqual({ section: tab, view: null });
  });

  it('falls back to the overview', () => {
    for (const raw of [null, '', 'nope', 'constructor']) expect(resolveSection(raw).section).toBe('overview');
  });

  it('sends pages that left Settings to their new home', () => {
    expect(LEFT_SETTINGS['quick-replies']).toMatch(/^\/agents/);
    expect(LEFT_SETTINGS.templates).toBe('/broadcasts/templates');
  });
});

it('pickView ignores a part the page does not have', () => {
  expect(pickView(ACCOUNT_VIEWS, 'business')).toBe('business');
  expect(pickView(ACCOUNT_VIEWS.slice(0, 4), 'business')).toBe('profile');
  expect(pickView(STAGE_VIEWS, null)).toBe('stages');
});
