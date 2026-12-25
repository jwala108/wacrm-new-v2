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

export interface BrandRow {
  id: string;
  brand_name: string | null;
  brand_logo_at: string | null;
}

export const NO_BRAND: Brand = { name: DEFAULT_BRAND_NAME, logo: null };

/** The date in the address makes every browser fetch a new logo at once. */
export function brandOf(row: BrandRow | null | undefined): Brand {
  if (!row) return NO_BRAND;
  return {
    name: row.brand_name?.trim() || DEFAULT_BRAND_NAME,
    logo: row.brand_logo_at ? `/api/brand/logo?a=${row.id}&v=${Date.parse(row.brand_logo_at)}` : null,
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isAccountId = (v: string | null | undefined): v is string => !!v && UUID.test(v);
