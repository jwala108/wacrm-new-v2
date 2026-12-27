import { cookies, headers } from 'next/headers';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { hostOf } from '@/lib/landing/open';
import { BRAND_COOKIE, brandOf, isAccountId, NO_BRAND, type Brand, type RawBrand } from './brand';

export async function accountBrand(accountId: string): Promise<Brand> {
  const { data } = await supabaseAdmin().rpc('account_brand', { p_account: accountId });
  return brandOf(data as RawBrand | null);
}

const AGENCY = 'id, brand_name, brand_logo_at';
function agencyBrandOf(row: { id: string; brand_name: string | null; brand_logo_at: string | null } | null): Brand {
  return brandOf(row && { name: row.brand_name, logo: row.brand_logo_at && `g=${row.id}&v=${Date.parse(row.brand_logo_at)}` });
}

export async function agencyBrand(agencyId: string): Promise<Brand> {
  const { data } = await supabaseAdmin().from('agencies').select(AGENCY).eq('id', agencyId).maybeSingle();
  return agencyBrandOf(data);
}

/**
 * Whose brand this browser shows, and how the manifest asks for it: the
 * business that signed in here last, else the agency whose domain this is,
 * else the only business that has a brand. Never throws, so a slow database
 * cannot take a page down over its name.
 */
export async function currentBrand(): Promise<{ owner: string | null; brand: Brand }> {
  const saved = (await cookies()).get(BRAND_COOKIE)?.value;
  try {
    if (isAccountId(saved)) return { owner: `a=${saved}`, brand: await accountBrand(saved) };
    const db = supabaseAdmin();
    const { data: agency } = await db
      .from('agencies').select(AGENCY).eq('domain', hostOf(await headers())).eq('domain_ok', true).maybeSingle();
    if (agency) return { owner: `g=${agency.id}`, brand: agencyBrandOf(agency) };
    const { data } = await db.from('accounts').select('id').not('brand_name', 'is', null).limit(2);
    if (data?.length === 1) return { owner: `a=${data[0].id}`, brand: await accountBrand(data[0].id) };
  } catch (err) {
    console.error('[brand]', err);
  }
  return { owner: null, brand: NO_BRAND };
}
