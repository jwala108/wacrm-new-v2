/** Shown where no business has given the CRM its own name yet. */
export const DEFAULT_BRAND_NAME = 'CRM';
/** Holds the account whose brand this browser shows, also before signing in. */
export const BRAND_COOKIE = 'brand';
export const BRAND_NAME_MAX = 40;

export interface Brand {
  name: string;
  /** Null: the CRM's own mark. */
  logo: string | null;
}

/** What account_brand() answers (migration 183): the account's own brand, else its agency's. */
export interface RawBrand {
  name: string | null;
  /** Whose logo and since when, as the logo route wants it. */
  logo: string | null;
}

export const NO_BRAND: Brand = { name: DEFAULT_BRAND_NAME, logo: null };

/** The date in the address makes every browser fetch a new logo at once. */
export function brandOf(raw: RawBrand | null | undefined): Brand {
  if (!raw) return NO_BRAND;
  return { name: raw.name || DEFAULT_BRAND_NAME, logo: raw.logo && `/api/brand/logo?${raw.logo}` };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isAccountId = (v: string | null | undefined): v is string => !!v && UUID.test(v);

/** Whose brand an address asks for: ?a=<account> or ?g=<agency>. */
export function brandOwner(url: string): { table: 'accounts' | 'agencies'; id: string } | null {
  const { searchParams } = new URL(url);
  const [a, g] = [searchParams.get('a'), searchParams.get('g')];
  return isAccountId(a) ? { table: 'accounts', id: a } : isAccountId(g) ? { table: 'agencies', id: g } : null;
}
