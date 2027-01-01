import { NextResponse } from "next/server";

import { withoutProtected } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { requireRole, type AccountContext } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import type { SupabaseClient } from "@supabase/supabase-js";

import { memberRpcError } from "./member-errors";

const t = getT("Api");

/** ~100 years: Supabase Auth has no "forever". */
export const BAN_FOREVER = "876000h";

/** False for the platform's people, and for an agency's unless the caller stands above them in it. */
async function belowInAgency(db: SupabaseClient, caller: string, member: string): Promise<boolean> {
  if ((await withoutProtected(db, [member], true)).length === 0) return false;
  const { data, error } = await db.from("agency_members").select("user_id, agency_id, role").in("user_id", [caller, member]);
  if (error) throw error;
  const them = data.find((m) => m.user_id === member);
  const me = data.find((m) => m.user_id === caller);
  return !them || (me?.agency_id === them.agency_id && (me?.role === "owner" || (me?.role === "admin" && them.role === "staff")));
}

/**
 * For the routes that touch a member's login with the service role: the
 * caller is an admin, the member is in the caller's account and below
 * them (managed_member(), migration 093), and not out of their reach
 * (belowInAgency), since such a login opens far more than this account.
 */
export async function authorizeMemberLogin(
  params: Promise<{ userId: string }>,
): Promise<
  NextResponse | { ctx: AccountContext; db: SupabaseClient; userId: string }
> {
  const ctx = await requireRole("admin");
  const limit = await checkRateLimit(`admin:memberLogin:${ctx.userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);

  const { userId } = await params;
  if (!isUuid(userId)) {
    return NextResponse.json({ error: t("common.notFound") }, { status: 404 });
  }
  const { error } = await ctx.supabase.rpc("managed_member", { p_user_id: userId });
  if (error) return memberRpcError(error);

  const db = supabaseAdmin();
  if (!(await belowInAgency(db, ctx.userId, userId))) {
    return NextResponse.json({ error: t("account.members.protected") }, { status: 403 });
  }
  return { ctx, db, userId };
}
