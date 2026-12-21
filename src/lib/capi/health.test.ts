import { describe, expect, it } from 'vitest';
import { eventHealthHint, type HealthRow } from './health';

const row = (status: HealthRow['status'], error_message: string | null = null): HealthRow => ({
  status,
  error_message,
});

describe('eventHealthHint', () => {
  it('is quiet when events are going out', () => {
    expect(eventHealthHint([row('sent'), row('sent'), row('skipped_no_clid')])).toBeNull();
    expect(eventHealthHint([])).toBeNull();
  });

  it('points at the token for code 190', () => {
    expect(eventHealthHint([row('failed', '[190] Invalid token'), row('sent')])).toBe('token');
  });

  it('points at the permission for codes 10 / 200', () => {
    expect(eventHealthHint([row('failed', '[200] Permissions error')])).toBe('permission');
    expect(eventHealthHint([row('failed', '[10] Application does not have permission')])).toBe('permission');
  });

  it('flags stale events and generic failures', () => {
    expect(eventHealthHint([row('failed', 'Event is older than 7 days — ...')])).toBe('window');
    expect(eventHealthHint([row('failed', '[500] boom')])).toBe('failing');
  });

  it('does not alarm on a single failure among many sends', () => {
    expect(eventHealthHint([row('failed', '[190] x'), row('sent'), row('sent')])).toBeNull();
  });

  it('reminds about test mode', () => {
    expect(eventHealthHint([row('sent')], { testEventCode: 'TEST1' })).toBe('test_mode');
  });

  it('notices when almost no lead came from an ad', () => {
    expect(eventHealthHint(Array.from({ length: 6 }, () => row('skipped_no_clid')))).toBe('organic');
  });
});

describe('eventHealthHint late_click', () => {
  const sent = (daysAfterClick: number): HealthRow => ({
    status: 'sent',
    error_message: null,
    event_time: '2026-12-21T12:00:00.000Z',
    click_at: new Date(Date.parse('2026-12-21T12:00:00Z') - daysAfterClick * 86_400_000).toISOString(),
  });

  it('warns when most sent events came more than 7 days after the click', () => {
    expect(eventHealthHint([sent(9), sent(12), sent(8), sent(1)])).toBe('late_click');
  });

  it('stays quiet when leads are marked in time', () => {
    expect(eventHealthHint([sent(1), sent(2), sent(9), sent(3)])).toBeNull();
  });
});
