import { describe, expect, it } from 'vitest';

import { COLUMNS, columnOrder } from './columns';

describe('columnOrder', () => {
  it('keeps the usual order until one is saved', () => {
    expect(columnOrder(null)).toEqual(COLUMNS);
  });

  it('follows the saved order, drops what it does not know and puts new columns beside their neighbour', () => {
    const saved = ['name', 'gone', 'name', ...COLUMNS.filter((c) => c !== 'name' && c !== 'stage')];
    const order = columnOrder(saved);
    expect(order.slice(0, 2)).toEqual(['name', 'added']);
    expect(order[order.indexOf('source') + 1]).toBe('stage');
    expect([...order].sort()).toEqual([...COLUMNS].sort());
  });
});
