import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Undo a user the calling request just created (service-role client).
 * accounts.owner_user_id is ON DELETE RESTRICT, so their brand-new,
 * empty personal account goes first; the profile cascades with it.
 * Deletes by owner id only, never by a profile's account_id. Errors are
 * logged, not thrown: the caller is already answering with a failure.
 */
export async function deleteNewUser(
  db: SupabaseClient,
  userId: string,
  logPrefix: string,
): Promise<void> {
  const acc = await db.from("accounts").delete().eq("owner_user_id", userId);
  if (acc.error) {
    console.error(`${logPrefix} delete personal account error:`, userId, acc.error.message);
  }
  const del = await db.auth.admin.deleteUser(userId);
  if (del.error) {
    console.error(`${logPrefix} deleteUser error:`, userId, del.error.message);
  }
}
