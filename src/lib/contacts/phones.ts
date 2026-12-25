import type { SupabaseClient } from '@supabase/supabase-js';

import { findExistingContact, isUniqueViolation, normalizeKey } from '@/lib/contacts/dedupe';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

export const PHONE_LABELS = ['whatsapp', 'alternate', 'home'] as const;
export const MAX_PHONES = 3;

export interface PhoneNumber {
  phone: string;
  label: (typeof PHONE_LABELS)[number] | null;
}

/** What cannot be saved: a new number without its country code, or one twice. */
export function phonesProblem(next: PhoneNumber[], saved: PhoneNumber[]): 'code' | 'twice' | null {
  const keys = next.map((n) => normalizeKey(n.phone));
  if (new Set(keys).size < keys.length) return 'twice';
  // Numbers saved before the "+" rule stay as they are.
  const here = new Set(saved.map((n) => n.phone.trim()));
  return next.some((n) => !here.has(n.phone.trim()) && !parseInternationalPhone(n.phone)) ? 'code' : null;
}

/** Extra numbers beside contacts.phone, in the order they were added. */
export async function extraPhones(db: SupabaseClient, contactId: string): Promise<PhoneNumber[]> {
  const { data } = await db.from('contact_phones').select('phone, label').eq('contact_id', contactId).order('created_at');
  return data ?? [];
}

/**
 * Saves all the numbers; the first gets the messages. `takenBy`: the contact
 * a number belongs to already, or '' when this person may not see that one.
 */
export async function savePhones(
  db: SupabaseClient, accountId: string, contactId: string, phones: PhoneNumber[],
): Promise<{ takenBy?: string; error?: string }> {
  const { error } = await db.rpc('save_contact_phones', { p_contact_id: contactId, p_phones: phones });
  if (!error) return {};
  if (!isUniqueViolation(error)) return { error: error.message };
  for (const { phone } of phones) {
    const other = await findExistingContact(db, accountId, phone);
    if (other && other.id !== contactId) return { takenBy: other.name || other.phone };
  }
  return { takenBy: '' };
}
