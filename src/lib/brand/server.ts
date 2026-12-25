import { cookies } from 'next/headers';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { BRAND_COOKIE, brandOf, isAccountId, NO_BRAND, type Brand, type BrandRow } from './brand';

const COLUMNS = 'id, brand_name, brand_logo_at';

export async function readBrand(accountId: string): Promise<Brand> {
  const { data } = await supabaseAdmin().from('accounts').select(COLUMNS).eq('id', accountId).maybeSingle();
  return brandOf(data as BrandRow | null);
}

/**
 * Whose brand this browser shows, and the account it belongs to: the one that
 * signed in here last, else the only business that has a brand. Never throws,
 * so a slow database cannot take a page down over its name.
 */
export async function currentBrand(): Promise<{ accountId: string | null; brand: Brand }> {
  const saved = (await cookies()).get(BRAND_COOKIE)?.value;
  try {
    if (isAccountId(saved)) return { accountId: saved, brand: await readBrand(saved) };
    const { data } = await supabaseAdmin().from('accounts').select(COLUMNS).not('brand_name', 'is', null).limit(2);
    const [only, other] = (data ?? []) as BrandRow[];
    if (only && !other) return { accountId: only.id, brand: brandOf(only) };
  } catch (err) {
    console.error('[brand]', err);
  }
  return { accountId: null, brand: NO_BRAND };
}
