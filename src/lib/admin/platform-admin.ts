// Guards for /api/admin/*: people of an agency (`agency_members`) work with
// its clients, platform admins (`platform_admins`) with the agencies. The
// lookups go through the service-role client, which the routes need anyway
// to act across accounts.

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Panel, PanelPart } from "@/lib/admin/panel";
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

export type AgencyRole = "owner" | "admin" | "staff";

export interface Agency {
  id: string;
  name: string;
  role: AgencyRole;
  panel: Panel;
}

/** The working agency this person belongs to, or null. */
export async function agencyOf(db: SupabaseClient, userId: string): Promise<Agency | null> {
  const { data, error } = await db
    .from("agency_members")
    .select("role, agency:agencies(id, name, brand_name, panel, disabled_at)")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[agencyOf] lookup error:", error);
    return null;
  }
  const row = data as unknown as {
    role: AgencyRole;
    agency: { id: string; name: string; brand_name: string | null; panel: Panel; disabled_at: string | null };
  } | null;
  if (!row || row.agency.disabled_at) return null;
  return { id: row.agency.id, name: row.agency.brand_name?.trim() || row.agency.name, role: row.role, panel: row.agency.panel };
}

export async function requireUser(): Promise<{ userId: string; db: SupabaseClient }> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) throw new UnauthorizedError();
  return { userId: user.id, db: supabaseAdmin() };
}

export async function requirePlatformAdmin(): Promise<{ userId: string; db: SupabaseClient }> {
  const { userId, db } = await requireUser();
  if (!(await isPlatformAdmin(db, userId))) throw new ForbiddenError();
  return { userId, db };
}

/** Anyone who works in an agency. `manage` keeps its staff out. */
export async function requireAgency(
  manage = false,
  part?: PanelPart,
): Promise<{ userId: string; db: SupabaseClient; agency: Agency }> {
  const { userId, db } = await requireUser();
  const agency = await agencyOf(db, userId);
  if (!agency || (manage && agency.role === "staff") || (part && agency.panel[part] === "off")) throw new ForbiddenError();
  return { userId, db, agency };
}
