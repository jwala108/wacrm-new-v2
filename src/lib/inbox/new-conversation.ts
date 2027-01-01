import type { SupabaseClient } from "@supabase/supabase-js";
import type { Contact } from "@/types";
import { CONTACT_PICKER_LIMIT } from "@/lib/contacts/contact-picker";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { findExistingContact, isUniqueViolation, normalizeKey } from "@/lib/contacts/dedupe";
import { homeCallingCode } from "@/lib/contacts/phone-country";
import { parseInternationalPhone } from "@/lib/whatsapp/phone-utils";

export type NewConversationContact = Pick<
  Contact,
  "id" | "name" | "phone" | "wa_username" | "wa_user_id" | "avatar_url"
>;

const NEW_CONVERSATION_CONTACT_COLUMNS =
  "id, name, phone, wa_username, wa_user_id, avatar_url";

export async function searchNewConversationContacts(
  db: SupabaseClient,
  accountId: string,
  rawSearch: string,
): Promise<NewConversationContact[]> {
  let query = db
    .from("contacts")
    .select(NEW_CONVERSATION_CONTACT_COLUMNS)
    .eq("account_id", accountId)
    .order("name")
    .limit(CONTACT_PICKER_LIMIT);
  const filter = contactSearchFilter(rawSearch);
  if (filter) query = query.or(filter);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as NewConversationContact[];
}

export async function findContactConversationId(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("conversations")
    .select("id")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.id as string | undefined) ?? null;
}

/**
 * A whole phone number typed in the search: "+919876543210". "code" when the
 * country code is missing, null when it is no number (yet).
 */
export function typedNumber(raw: string, timeZone: string): string | "code" | null {
  const compact = raw.trim().replace(/[\s().-]/g, "");
  if (!/^\+?\d{8,15}$/.test(compact)) return null;
  const home = homeCallingCode(timeZone);
  const local = /^(?:0|91)?([6-9]\d{9})$/.exec(compact);
  const digits = parseInternationalPhone(home && local ? home + local[1] : compact);
  return digits ? `+${digits}` : compact.startsWith("+") || compact.length < 10 ? null : "code";
}

/**
 * The contact with this number, added when there is none. One in the Trash
 * comes back with its chat. Null: it belongs to a contact this person may
 * not see.
 */
export async function contactForNumber(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  phone: string,
): Promise<NewConversationContact | null> {
  const { error: restoreError } = await db.rpc("restore_contacts_by_phone", { p_phones: [normalizeKey(phone)] });
  if (restoreError) throw new Error(restoreError.message);
  const existing = await findExistingContact(db, accountId, phone);
  if (existing) return existing as unknown as NewConversationContact;
  const { data, error } = await db
    .from("contacts")
    .insert({ account_id: accountId, user_id: userId, phone, lead_source: "manual" })
    .select(NEW_CONVERSATION_CONTACT_COLUMNS)
    .single();
  if (isUniqueViolation(error)) return null;
  if (error) throw new Error(error.message);
  return data as NewConversationContact;
}
