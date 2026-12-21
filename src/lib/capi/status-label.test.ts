import { describe, expect, it } from 'vitest';
import { formatEventValue, latestEventByContact } from './status-label';

describe('formatEventValue', () => {
  it('formats a whole rupee amount without decimals', () => {
    expect(formatEventValue(5000, 'INR', 'en-IN')).toBe('₹5,000');
  });

  it('keeps cents when present', () => {
    expect(formatEventValue(12.5, 'USD', 'en-US')).toBe('$12.50');
  });

  it('returns null for missing or zero values', () => {
    expect(formatEventValue(null, 'USD', 'en')).toBeNull();
    expect(formatEventValue(0, 'USD', 'en')).toBeNull();
  });

  it('falls back to number + code for an unknown currency', () => {
    expect(formatEventValue(10, 'ZZZZ', 'en')).toBe('10 ZZZZ');
  });
});

describe('latestEventByContact', () => {
  it('picks the newest row per contact', () => {
    const rows = [
      { contact_id: 'a', created_at: '2026-01-01T00:00:00Z' },
      { contact_id: 'b', created_at: '2026-01-02T00:00:00Z' },
      { contact_id: 'a', created_at: '2026-01-03T00:00:00Z' },
    ];
    const map = latestEventByContact(rows);
    expect(map.get('a')).toBe(2);
    expect(map.get('b')).toBe(1);
  });
});
