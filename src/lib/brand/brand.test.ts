import { describe, expect, it } from 'vitest';

import { brandOf, brandOwner, isAccountId, NO_BRAND } from './brand';

const id = '11111111-2222-3333-4444-555555555555';

describe('brandOf', () => {
  it('uses the neutral name until somebody sets one', () => {
    expect(brandOf(null)).toEqual(NO_BRAND);
    expect(brandOf({ name: null, logo: null })).toEqual({ name: 'CRM', logo: null });
  });

  it('points the logo at our own route', () => {
    expect(brandOf({ name: 'Asha Classes', logo: `a=${id}&v=1` })).toEqual({ name: 'Asha Classes', logo: `/api/brand/logo?a=${id}&v=1` });
  });
});

it('brandOwner tells a business from an agency', () => {
  const of = (query: string) => brandOwner(`https://crm.test/api/brand/logo?${query}`);
  expect(of(`a=${id}&v=1`)).toEqual({ table: 'accounts', id });
  expect(of(`g=${id}`)).toEqual({ table: 'agencies', id });
  expect(of('a=1 or 1=1')).toBeNull();
});

it('isAccountId refuses anything but an id', () => {
  expect(isAccountId(id)).toBe(true);
  for (const v of ['', null, undefined, `${id},x`, '1 or 1=1']) expect(isAccountId(v)).toBe(false);
});
