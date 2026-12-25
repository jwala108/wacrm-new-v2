import { describe, expect, it } from 'vitest';

import { brandOf, isAccountId, NO_BRAND } from './brand';

const id = '11111111-2222-3333-4444-555555555555';

describe('brandOf', () => {
  it('uses the neutral name until the business sets one', () => {
    expect(brandOf(null)).toEqual(NO_BRAND);
    expect(brandOf({ id, brand_name: '  ', brand_logo_at: null })).toEqual({ name: 'CRM', logo: null });
  });

  it('gives a new logo a new address', () => {
    const at = (brand_logo_at: string) => brandOf({ id, brand_name: 'Asha Classes', brand_logo_at });
    expect(at('2026-12-25T10:00:00Z').name).toBe('Asha Classes');
    expect(at('2026-12-25T10:00:00Z').logo).toContain(`a=${id}`);
    expect(at('2026-12-25T10:00:00Z').logo).not.toBe(at('2026-12-25T10:00:01Z').logo);
  });
});

it('isAccountId refuses anything but an id', () => {
  expect(isAccountId(id)).toBe(true);
  for (const v of ['', null, undefined, `${id},x`, '1 or 1=1']) expect(isAccountId(v)).toBe(false);
});
