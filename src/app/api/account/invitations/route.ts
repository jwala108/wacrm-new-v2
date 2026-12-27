// ============================================================
// /api/account/invitations
//
//   GET  — list invites nobody has used yet, expired ones too.
//   POST — create a new invite link for one email. Any earlier unused
//          link for that email stops working.
//
// Both admin+. The list endpoint is what the Members tab uses to
// populate the "Pending invitations" section; create is what the
// "Invite member" dialog calls.
//
// IMPORTANT: the plaintext token is returned exactly ONCE — in
// the POST response. We store only the SHA-256 hash on the row,
// so neither GET nor a future PATCH can ever resurface the
// link. The admin sees it in the creation modal, copies it, and
// shares it via WhatsApp/Slack/whatever they like. If they
// dismiss the modal without copying, the only recourse is to
// revoke and re-issue.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { memberRpcError } from "@/lib/account/member-errors";
import {
  clampExpiryDays,
  generateInviteToken,
  inviteExpiresAt,
  inviteUrl,
} from "@/lib/auth/invitations";
import { parsePermissions } from "@/lib/auth/permissions";
import { isAccountRole } from "@/lib/auth/roles";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";
import { crmUrl } from "@/lib/admin/crm-url";
import { supabaseAdmin } from "@/lib/flows/admin-client";

const t = getT("Api");

const MAX_EMAIL_LEN = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  try {
    const ctx = await requireRole("admin");

    const { data, error } = await ctx.supabase
      .from("account_invitations")
      .select(
        "id, role, email, label, permissions, created_at, expires_at",
      )
      .eq("account_id", ctx.accountId)
      .is("accepted_at", null)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[GET /api/account/invitations] fetch error:", error);
      return NextResponse.json(
        { error: t('account.invitations.loadFailed') },
        { status: 500 },
      );
    }

    return NextResponse.json({ invitations: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");

    // 30/min per user. The Members tab is a clicks-only UI so any
    // legitimate admin is far below this; the cap exists to keep
    // a script run in a loop or a compromised admin session from
    // flooding `account_invitations` with rows.
    const limit = await checkRateLimit(
      `admin:inviteCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { role?: unknown; expiresInDays?: unknown; email?: unknown; permissions?: unknown }
      | null;

    const role = body?.role;
    if (!isAccountRole(role) || role === "owner") {
      // The DB CHECK already rejects 'owner', but failing fast
      // here gives a clearer 400 than the eventual constraint
      // violation surfaced as a 500.
      return NextResponse.json(
        { error: t('account.invitations.roleInvalid') },
        { status: 400 },
      );
    }

    const expiresInDaysRaw = body?.expiresInDays;
    // `clampExpiryDays` tolerates undefined / NaN / negatives by
    // collapsing to the safe default, so we just pass the raw
    // value through after a type narrow.
    const expiresInDays =
      typeof expiresInDaysRaw === "number" ? expiresInDaysRaw : undefined;
    const expiryDays = clampExpiryDays(expiresInDays);
    const expiresAt = inviteExpiresAt(expiryDays);

    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL_RE.test(email) || email.length > MAX_EMAIL_LEN) {
      return NextResponse.json({ error: t("invitations.emailInvalid") }, { status: 400 });
    }
    const permissions = parsePermissions(body?.permissions ?? {});
    if (!permissions) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }

    const { data: here, error: hereError } = await ctx.supabase
      .from("profiles")
      .select("email")
      .eq("account_id", ctx.accountId);
    if (hereError) throw hereError;
    if ((here ?? []).some((m) => (m.email as string | null)?.toLowerCase() === email)) {
      return NextResponse.json({ error: t("account.invitations.alreadyHere") }, { status: 409 });
    }

    const { token, hash } = generateInviteToken();

    const { data, error } = await ctx.supabase
      .from("account_invitations")
      .insert({
        account_id: ctx.accountId,
        token_hash: hash,
        role,
        created_by_user_id: ctx.userId,
        email,
        permissions,
        expires_at: expiresAt.toISOString(),
      })
      .select("id, role, email, permissions, expires_at, created_at")
      .single();

    if (error?.code === "42501") return memberRpcError(error);
    if (error || !data) {
      console.error("[POST /api/account/invitations] insert error:", error);
      return NextResponse.json(
        { error: t('account.invitations.createFailed') },
        { status: 500 },
      );
    }

    // Only now: a failed insert must not leave the person without any link.
    const { error: oldError } = await ctx.supabase
      .from("account_invitations")
      .delete()
      .eq("account_id", ctx.accountId)
      .eq("email", email)
      .is("accepted_at", null)
      .neq("id", data.id);
    if (oldError) console.error("[POST /api/account/invitations] cleanup error:", oldError);

    return NextResponse.json(
      {
        invitation: data,
        // Plaintext payload — visible to the admin exactly once.
        token,
        url: inviteUrl(token, await crmUrl(request, supabaseAdmin(), ctx.accountId)),
        expiresInDays: expiryDays,
      },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
