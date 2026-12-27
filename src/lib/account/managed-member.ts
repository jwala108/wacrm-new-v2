import { NextResponse } from "next/server";

import { withoutPlatformAdmins } from "@/lib/admin/clients";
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

/**
 * For the routes that touch a member's login with the service role: the
 * caller is an admin, the member is in the caller's account and below
 * them (managed_member(), migration 093), and is not a platform admin,
 * whose login reaches far beyond this account.
 */
export async function authorizeMemberLogin(
  params: Promise<{ userId: string }>,
): Promise<
  NextResponse | { ctx: AccountContext; db: SupabaseClient; userId: string; email: string; name: string }
> {
  const ctx = await requireRole("admin");
  const limit = await checkRateLimit(`admin:memberLogin:${ctx.userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);

  const { userId } = await params;
  if (!isUuid(userId)) {
    return NextResponse.json({ error: t("common.notFound") }, { status: 404 });
  }
  const { data, error } = await ctx.supabase.rpc("managed_member", { p_user_id: userId });
  if (error) return memberRpcError(error);

  const db = supabaseAdmin();
  if ((await withoutPlatformAdmins(db, [userId])).length === 0) {
    return NextResponse.json({ error: t("account.members.protected") }, { status: 403 });
  }
  const member = data as { email: string | null; full_name: string | null };
  return { ctx, db, userId, email: member.email ?? "", name: member.full_name || member.email || "" };
}
