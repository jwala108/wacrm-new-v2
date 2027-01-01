// PATCH /api/account/members/[userId]
//   { role, to? }        — change the role. A viewer keeps no leads: `to` is
//                          who gets them, nobody named shares them equally.
//   { permissions }      — switch single permissions on or off.
//   { blocked }          — every feature this member may not use (migration 204).
//
// Admin+. The database functions (migration 093) decide who may change
// whom; here the request is only checked and forwarded.

import { NextResponse } from "next/server";

import { memberRpcError } from "@/lib/account/member-errors";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { parsePermissions } from "@/lib/auth/permissions";
import { isAccountRole } from "@/lib/auth/roles";
import { isUuid } from "@/lib/api/v1/pagination";
import { MEMBER_FEATURES } from "@/lib/features/api";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const t = getT("Api");

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const ctx = await requireRole("admin");
    const limit = await checkRateLimit(`admin:memberRole:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { userId } = await params;
    if (!isUuid(userId)) {
      return NextResponse.json({ error: t("common.notFound") }, { status: 404 });
    }
    const body = (await request.json().catch(() => null)) as {
      role?: unknown;
      to?: unknown;
      permissions?: unknown;
      blocked?: unknown;
    } | null;

    if (body?.permissions !== undefined) {
      const permissions = parsePermissions(body.permissions);
      if (!permissions) {
        return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
      }
      const { error } = await ctx.supabase.rpc("set_member_permissions", {
        p_user_id: userId,
        p_permissions: permissions,
      });
      if (error) return memberRpcError(error);
      return NextResponse.json({ ok: true });
    }

    if (body?.blocked !== undefined) {
      const blocked = body.blocked;
      if (!Array.isArray(blocked) || !blocked.every((f) => MEMBER_FEATURES.includes(f))) {
        return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
      }
      const { error } = await ctx.supabase.rpc("set_member_features", { p_user_id: userId, p_features: blocked });
      if (error) return memberRpcError(error);
      return NextResponse.json({ ok: true });
    }

    const role = body?.role;
    if (!isAccountRole(role)) {
      return NextResponse.json({ error: t("account.members.roleInvalid") }, { status: 400 });
    }
    if (role === "owner") {
      return NextResponse.json(
        { error: t("account.members.useTransferOwnership") },
        { status: 400 },
      );
    }
    if (role === "viewer" && typeof body?.to === "string") {
      if (!isUuid(body.to)) {
        return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
      }
      const { error } = await ctx.supabase.rpc("hand_over_member", {
        p_user_id: userId,
        p_to: body.to,
      });
      if (error) return memberRpcError(error);
    }
    const { error } = await ctx.supabase.rpc("set_member_role", {
      p_user_id: userId,
      p_new_role: role,
    });
    if (error) return memberRpcError(error);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
