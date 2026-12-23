import { describe, expect, it } from 'vitest';

import { taskGroup } from './tasks';

describe('taskGroup', () => {
  const now = new Date(2026, 11, 23, 15, 0);
  it('splits by time, not only by day', () => {
    expect(taskGroup(new Date(2026, 11, 23, 14, 59).toISOString(), now)).toBe('overdue');
    expect(taskGroup(new Date(2026, 11, 23, 23, 0).toISOString(), now)).toBe('today');
    expect(taskGroup(new Date(2026, 11, 24, 0, 30).toISOString(), now)).toBe('upcoming');
  });
});
