import { describe, expect, it } from 'vitest';

import {
  META_EVENTS,
  buildCtwaEvent,
  isMetaEvent,
  isWithinMetaWindow,
  clickWindowDaysLeft,
  isWithinClickWindow,
} from './events';

const CLID = 'ARAkLkA8rmlFeiCktEJQ-QTwRiyYHAFDLMNDBH0CD3qpjd0HR4irJ6LEkR7JwFF4Xv_nO2E4';

describe('buildCtwaEvent', () => {
  const base = {
    eventId: 'evt-1',
    eventTime: new Date('2026-12-21T10:00:00Z'),
    wabaId: '1234567890',
    ctwaClid: CLID,
  };

  it('builds the business-messaging shape Meta requires', () => {
    const ev = buildCtwaEvent({ ...base, eventName: 'QualifiedLead' });
    expect(ev).toEqual({
      event_name: 'QualifiedLead',
      event_time: 1797847200,
      event_id: 'evt-1',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: {
        whatsapp_business_account_id: '1234567890',
        ctwa_clid: CLID,
      },
    });
  });

  it('sends ctwa_clid raw — never hashed, trimmed or re-cased', () => {
    const ev = buildCtwaEvent({ ...base, eventName: 'QualifiedLead' });
    expect((ev.user_data as Record<string, string>).ctwa_clid).toBe(CLID);
  });

  it('adds value + upper-cased currency for Purchase only', () => {
    const purchase = buildCtwaEvent({
      ...base,
      eventName: 'Purchase',
      value: 5000,
      currency: 'inr',
    });
    expect(purchase.custom_data).toEqual({ currency: 'INR', value: 5000 });

    const lead = buildCtwaEvent({
      ...base,
      eventName: 'LeadSubmitted',
      value: 5000,
      currency: 'INR',
    });
    expect(lead.custom_data).toBeUndefined();
  });

  it('falls back to a zero value when none is known', () => {
    const ev = buildCtwaEvent({ ...base, eventName: 'Purchase', value: null });
    expect(ev.custom_data).toEqual({ currency: 'USD', value: 0 });
  });
});

describe('isWithinMetaWindow', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  it('accepts recent events and the exact 7-day edge', () => {
    expect(isWithinMetaWindow(new Date('2026-12-21T11:59:00Z'), now)).toBe(true);
    expect(isWithinMetaWindow(new Date('2026-12-14T12:00:00Z'), now)).toBe(true);
  });
  it('rejects anything older than 7 days', () => {
    expect(isWithinMetaWindow(new Date('2026-12-14T11:59:59Z'), now)).toBe(false);
  });
});

describe('isMetaEvent', () => {
  it('knows every mapped event and rejects look-alikes', () => {
    for (const e of META_EVENTS) expect(isMetaEvent(e)).toBe(true);
    expect(isMetaEvent('LeadQualified')).toBe(false);
    expect(isMetaEvent(null)).toBe(false);
  });
});

describe('click attribution window', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

  it('counts the days left of the 7 after the ad click', () => {
    expect(clickWindowDaysLeft(daysAgo(2), now)).toBeCloseTo(5);
    expect(isWithinClickWindow(daysAgo(6.9), now)).toBe(true);
  });

  it('is over once the click is more than 7 days old', () => {
    expect(isWithinClickWindow(daysAgo(7.1), now)).toBe(false);
    expect(clickWindowDaysLeft(daysAgo(10), now)).toBeCloseTo(-3);
  });

  it('does not warn when the click time is unknown', () => {
    expect(clickWindowDaysLeft(null, now)).toBeNull();
    expect(isWithinClickWindow(undefined, now)).toBe(true);
    expect(isWithinClickWindow('not a date', now)).toBe(true);
  });
});
