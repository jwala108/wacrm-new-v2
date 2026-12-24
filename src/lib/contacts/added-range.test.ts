import { describe, expect, it } from 'vitest';

import { addedRange, isAdded } from './added-range';

const now = new Date(2026, 11, 24, 15, 30);
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString();

describe('addedRange', () => {
  it('covers whole days of the viewer', () => {
    expect(addedRange('today', now)).toEqual({ from: at(2026, 12, 24), before: null });
    expect(addedRange('yesterday', now)).toEqual({ from: at(2026, 12, 23), before: at(2026, 12, 24) });
    expect(addedRange('7d', now).from).toBe(at(2026, 12, 18));
    expect(addedRange('month', now).from).toBe(at(2026, 12, 1));
  });

  it('includes the last chosen day, and takes one side alone', () => {
    expect(addedRange('2026-12-01..2026-12-31', now)).toEqual({ from: at(2026, 12, 1), before: at(2027, 1, 1) });
    expect(addedRange('..2026-12-10', now)).toEqual({ from: null, before: at(2026, 12, 11) });
    expect(addedRange(null, now)).toEqual({ from: null, before: null });
  });

  it('knows its own values', () => {
    expect(['7d', '2026-12-01..'].every(isAdded)).toBe(true);
    expect(['..', 'soon', 7, null].some(isAdded)).toBe(false);
  });
});
