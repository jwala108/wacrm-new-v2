// ============================================================
// GET /api/account/members
//
// Lists every member of the caller's account. Any member can call
// it (the Members tab is shown to admins+, but agents/viewers see
// a read-only roster too).
//
// Field visibility
//   Sensitive fields (email) are returned only when the caller is
//   admin+. Agents and viewers see name + avatar + role + joined
//   date only. This mirrors the design decision from the planning
//   phase: "agent/viewer sees names only".
//
// POST { name, email, role, permissions } (admin+)
//   → 201 { email, password, loginUrl }, shown once: the admin passes it on.
// ============================================================

import { NextResponse } from "next/server";

import { createLogin } from "@/lib/admin/create-login";
import { crmUrl } from "@/lib/admin/crm-url";
import { getCurrentAccount, requireRole, toErrorResponse } from "@/lib/auth/account";
import { parsePermissions } from "@/lib/auth/permissions";
import { canManageMembers, isAccountRole } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import type { AccountMember } from "@/types";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

interface ProfileRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  avatar_url: string | null;
  account_role: string;
  created_at: string;
  blocked_at: string | null;
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    // RLS on profiles allows reading any row whose account matches
    // the caller's, so this query is naturally account-scoped.
    const { data, error } = await ctx.supabase
      .from("profiles")
      .select("user_id, full_name, email, avatar_url, account_role, created_at, blocked_at")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[GET /api/account/members] fetch error:", error);
      return NextResponse.json(
        { error: t('account.members.loadFailed') },
        { status: 500 },
      );
    }

    const canSeeEmails = canManageMembers(ctx.role);

    const members: AccountMember[] = (data as ProfileRow[]).flatMap((row) => {
      // Defensive: the DB enum should never let an unknown role
      // through, but if a migration ever broadens the enum without
      // updating TS, skip the row rather than crash the page.
      if (!isAccountRole(row.account_role)) return [];
      return [
        {
          user_id: row.user_id,
          full_name: row.full_name ?? "",
          email: canSeeEmails ? row.email : null,
          avatar_url: row.avatar_url,
          role: row.account_role,
          joined_at: row.created_at,
          blocked: row.blocked_at !== null,
        },
      ];
    });

    return NextResponse.json({ members });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const limit = await checkRateLimit(`admin:memberLogin:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.clone().json().catch(() => null)) as { role?: unknown; permissions?: unknown } | null;
    const role = body?.role;
    const permissions = parsePermissions(body?.permissions ?? {});
    if (!isAccountRole(role) || role === "owner" || !permissions) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    // As managed_member(): admins are the owner's to add.
    if (role === "admin" && ctx.role !== "owner") {
      return NextResponse.json({ error: t("account.members.ownerOnly") }, { status: 403 });
    }
    const db = supabaseAdmin();
    const made = await createLogin(db, request, async (_own, userId) => {
      const { error } = await db.rpc("add_member", {
        p_actor: ctx.userId, p_account: ctx.accountId, p_user: userId, p_role: role, p_permissions: permissions,
      });
      if (error) console.error("[POST /api/account/members] add error:", error);
      return !error;
    });
    if (made instanceof Response) return made;
    return NextResponse.json(
      { email: made.email, password: made.password, loginUrl: `${await crmUrl(request, db, ctx.accountId)}/login` },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
