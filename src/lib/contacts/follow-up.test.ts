import { describe, expect, it } from 'vitest';
import { followUpStatus, isoDate } from './follow-up';

describe('follow-up date helpers', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(isoDate(new Date(2026, 11, 22))).toBe('2026-12-22');
  });

  it('classifies overdue / today / upcoming', () => {
    expect(followUpStatus('2026-12-21', '2026-12-22')).toBe('overdue');
    expect(followUpStatus('2026-12-22', '2026-12-22')).toBe('today');
    expect(followUpStatus('2026-12-23', '2026-12-22')).toBe('upcoming');
    expect(followUpStatus(null)).toBeNull();
  });
});
