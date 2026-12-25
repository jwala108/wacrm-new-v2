import type { SupabaseClient } from '@supabase/supabase-js';

import {
  findPhoneCountry,
  phoneCountryLikePattern,
  phoneMatchesCountry,
} from '@/lib/contacts/phone-country';
import { normalizeKey } from '@/lib/contacts/dedupe';
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query';
import type { Contact } from '@/types';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export type AudienceType = 'stages' | 'all' | 'tags' | 'custom_field' | 'csv' | 'contacts';

export interface CsvAudienceRow {
  phone: string;
  name?: string;
}

export interface AudienceConfig {
  type: AudienceType;
  stageIds?: string[];
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: CsvAudienceRow[];
  /** The people ticked on the contacts page. */
  contactIds?: string[];
  excludeTagIds?: string[];
  countryCode?: string;
}

async function withContext<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to fetch ${label}: ${message}`);
  }
}

export function fetchTaggedContactIds(
  db: SupabaseClient,
  tagIds: readonly string[],
): Promise<Set<string>> {
  return withContext('contact tags', async () => {
    const rows = await fetchAllInChunks<{ contact_id: string }, string>(
      tagIds,
      (slice, from, to) =>
        db
          .from('contact_tags')
          .select('contact_id')
          .in('tag_id', slice)
          .order('id')
          .range(from, to),
    );
    return new Set(rows.map((row) => row.contact_id));
  });
}

function fetchStageContactIds(db: SupabaseClient, stageIds: readonly string[]): Promise<Set<string>> {
  return withContext('lead stages', async () => {
    const rows = await fetchAllPages<{ id: string }>((from, to) =>
      db.from('contacts').select('id').in('lead_stage_id', stageIds).order('id').range(from, to),
    );
    return new Set(rows.map((row) => row.id));
  });
}

export function fetchCustomFieldContactIds(
  db: SupabaseClient,
  filter: CustomFieldFilter,
): Promise<Set<string>> {
  return withContext('custom field matches', async () => {
    const { fieldId, operator, value } = filter;
    const rows = await fetchAllPages<{ contact_id: string }>((from, to) => {
      let query = db
        .from('contact_custom_values')
        .select('contact_id')
        .eq('custom_field_id', fieldId);
      if (operator === 'is') query = query.eq('value', value);
      else if (operator === 'is_not') query = query.neq('value', value);
      else query = query.ilike('value', `%${value}%`);
      return query.order('id').range(from, to);
    });
    return new Set(rows.map((row) => row.contact_id));
  });
}

export function fetchContactsByIds(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Contact[]> {
  return withContext('contacts', () =>
    fetchAllInChunks<Contact, string>(ids, (slice, from, to) =>
      db.from('contacts').select('*').in('id', slice).order('id').range(from, to),
    ),
  );
}

export function fetchAllContacts(
  db: SupabaseClient,
  phonePattern: string | null = null,
): Promise<Contact[]> {
  return withContext('contacts', () =>
    fetchAllPages<Contact>((from, to) => {
      const query = db.from('contacts').select('*');
      const filtered = phonePattern
        ? query.like('phone_normalized', phonePattern)
        : query;
      return filtered.order('id').range(from, to);
    }),
  );
}

export function fetchCountryContactIds(
  db: SupabaseClient,
  phonePattern: string,
): Promise<Set<string>> {
  return withContext('contacts by country', async () => {
    const rows = await fetchAllPages<{ id: string }>((from, to) =>
      db
        .from('contacts')
        .select('id')
        .like('phone_normalized', phonePattern)
        .order('id')
        .range(from, to),
    );
    return new Set(rows.map((row) => row.id));
  });
}

function hasUnknownCountry(audience: AudienceConfig): boolean {
  return Boolean(audience.countryCode) && !findPhoneCountry(audience.countryCode);
}

function csvRowsInCountry(audience: AudienceConfig): CsvAudienceRow[] {
  const rows = audience.csvContacts ?? [];
  const { countryCode } = audience;
  if (!countryCode) return rows;
  return rows.filter((row) => phoneMatchesCountry(row.phone, countryCode));
}

async function fetchCountryFilter(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string> | null> {
  const pattern = phoneCountryLikePattern(audience.countryCode);
  return pattern ? fetchCountryContactIds(db, pattern) : null;
}

/** Contacts who opted out of marketing or are blocked, id to normalized phone. */
function fetchOptedOut(db: SupabaseClient): Promise<Map<string, string>> {
  return withContext('opted-out contacts', async () => {
    const rows = await fetchAllPages<{ id: string; phone_normalized: string }>((from, to) =>
      db
        .from('contacts')
        .select('id, phone_normalized')
        .or('opted_out_at.not.is.null,blocked_at.not.is.null')
        .order('id')
        .range(from, to),
    );
    return new Map(rows.map((row) => [row.id, row.phone_normalized]));
  });
}

async function fetchExcludedIds(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string>> {
  if (!audience.excludeTagIds || audience.excludeTagIds.length === 0) {
    return new Set();
  }
  return fetchTaggedContactIds(db, audience.excludeTagIds);
}

function hasCustomFieldFilter(
  audience: AudienceConfig,
): audience is AudienceConfig & { customField: CustomFieldFilter } {
  return Boolean(audience.customField?.fieldId);
}

async function fetchAudienceContactIds(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string> | null> {
  if (audience.type === 'stages' && audience.stageIds?.length) {
    return fetchStageContactIds(db, audience.stageIds);
  }
  if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
    return fetchTaggedContactIds(db, audience.tagIds);
  }
  if (audience.type === 'custom_field' && hasCustomFieldFilter(audience)) {
    return fetchCustomFieldContactIds(db, audience.customField);
  }
  if (audience.type === 'contacts' && audience.contactIds?.length) {
    return new Set(audience.contactIds);
  }
  return null;
}

export async function resolveAudienceContacts(
  db: SupabaseClient,
  audience: AudienceConfig,
  resolveCsv: (rows: CsvAudienceRow[]) => Promise<Contact[]>,
): Promise<Contact[]> {
  if (hasUnknownCountry(audience)) return [];
  const excluded = await fetchExcludedIds(db, audience);
  const keep = (contact: Contact) => !excluded.has(contact.id) && !contact.opted_out_at && !contact.blocked_at;

  if (audience.type === 'all') {
    const pattern = phoneCountryLikePattern(audience.countryCode);
    return (await fetchAllContacts(db, pattern)).filter(keep);
  }
  if (audience.type === 'csv') {
    const rows = csvRowsInCountry(audience);
    if (rows.length === 0) return [];
    return (await resolveCsv(rows)).filter(keep);
  }

  const ids = await fetchAudienceContactIds(db, audience);
  if (!ids) return [];
  const inCountry = await fetchCountryFilter(db, audience);
  const wanted = [...ids].filter(
    (id) => !excluded.has(id) && (!inCountry || inCountry.has(id)),
  );
  if (wanted.length === 0) return [];
  return (await fetchContactsByIds(db, wanted)).filter(keep);
}

export interface AudienceSize {
  /** How many will get the broadcast. */
  reach: number;
  /** How many match but opted out, so they are left out. */
  optedOut: number;
}

function sizeOf(ids: Iterable<string>, optedOut: Map<string, string>): AudienceSize {
  const size = { reach: 0, optedOut: 0 };
  for (const id of ids) {
    if (optedOut.has(id)) size.optedOut++;
    else size.reach++;
  }
  return size;
}

/** Null while the audience is not fully chosen. */
export async function measureAudience(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<AudienceSize | null> {
  if (hasUnknownCountry(audience)) return { reach: 0, optedOut: 0 };

  if (audience.type === 'csv') {
    if (!audience.csvContacts || audience.csvContacts.length === 0) return null;
    const phones = new Set((await fetchOptedOut(db)).values());
    const rows = csvRowsInCountry(audience);
    const optedOut = rows.filter((row) => phones.has(normalizeKey(row.phone))).length;
    return { reach: rows.length - optedOut, optedOut };
  }

  if (audience.type === 'custom_field' && !audience.customField?.value) {
    return null;
  }

  const excluded = await fetchExcludedIds(db, audience);

  if (audience.type === 'all') {
    const optedOut = await fetchOptedOut(db);
    const inCountry = await fetchCountryFilter(db, audience);
    if (inCountry) {
      return sizeOf([...inCountry].filter((id) => !excluded.has(id)), optedOut);
    }
    const { count, error } = await db
      .from('contacts')
      .select('id', { count: 'exact', head: true });
    if (error) throw new Error(`Failed to count contacts: ${error.message}`);
    const left = [...optedOut.keys()].filter((id) => !excluded.has(id)).length;
    return { reach: Math.max(0, (count ?? 0) - excluded.size - left), optedOut: left };
  }

  const ids = await fetchAudienceContactIds(db, audience);
  if (!ids) return null;
  const inCountry = await fetchCountryFilter(db, audience);
  return sizeOf(
    [...ids].filter((id) => !excluded.has(id) && (!inCountry || inCountry.has(id))),
    await fetchOptedOut(db),
  );
}

const CHOSEN_KEY = 'broadcast.chosenContacts';

/** Takes the people ticked on the contacts page along to the broadcast page. */
export function saveChosenContacts(ids: string[]) {
  sessionStorage.setItem(CHOSEN_KEY, JSON.stringify(ids));
}

export function chosenContacts(): string[] {
  const ids: unknown = JSON.parse(sessionStorage.getItem(CHOSEN_KEY) ?? '[]');
  return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
}
