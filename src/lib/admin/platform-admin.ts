// Guard for /api/admin/* — the caller must have a row in
// `platform_admins`. That table's RLS only lets a user read their own
// row, so the lookup goes through the service-role client, which is also
// what admin routes need to act across accounts.

import type { SupabaseClient } from "@supabase/supabase-js";

import { ForbiddenError, UnauthorizedError } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { createClient } from "@/lib/supabase/server";

export async function isPlatformAdmin(
  db: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[isPlatformAdmin] lookup error:", error);
    return false;
  }
  return !!data;
}

export async function requirePlatformAdmin(): Promise<{
  userId: string;
  email: string;
  db: SupabaseClient;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) throw new UnauthorizedError();

  const db = supabaseAdmin();
  if (!(await isPlatformAdmin(db, user.id))) throw new ForbiddenError();

  return { userId: user.id, email: user.email ?? "", db };
}
