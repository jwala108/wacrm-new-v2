// ============================================================
// POST /api/invitations/[token]/signup
//
// Public. Public sign-up is switched off in Supabase, so the
// browser's `auth.signUp` fails for everyone; a visitor holding a
// live team invite gets their login here instead, through the admin
// API (which ignores that switch). The email is marked confirmed:
// the invite link itself is the proof the inviter wanted them in.
//
// The invite is redeemed here, before answering, so one link yields
// one login: a second sign-up on it fails at peek. `redeem_invitation`
// needs `auth.uid()`, so we sign in as the new user on a stateless
// client (no cookies, nothing persisted). Any failure after the user
// exists deletes it again, so no stray personal CRM is left for the
// admin panel to list as a client. The browser then signs in itself.
//
// Body: { full_name, email, password } → { ok: true }
//   - 400 invalid body / invite not_found, expired or used
//   - 409 email already registered / redeem conflict
//   - 429 rate limited (per IP, same budget as redeem)
//
// The password, session and tokens are never logged or returned.
// ============================================================

import { NextResponse } from "next/server";
import {
  createClient as createStatelessClient,
  type PostgrestError,
  type SupabaseClient,
} from "@supabase/supabase-js";

import { hashInviteToken } from "@/lib/auth/invitations";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

const t = getT("Api");

/** Same floor as MIN_PASSWORD in src/components/settings/password-form.tsx. */
const MIN_PASSWORD = 8;
const MAX_NAME_LEN = 100;
const MAX_EMAIL_LEN = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same test as POST /api/admin/clients.
function isEmailTaken(error: { message?: string; code?: string }): boolean {
  return (
    error.code === "email_exists" ||
    /already (been )?registered|already exists/i.test(error.message ?? "")
  );
}

function bad(error: string, status = 400): NextResponse {
  return NextResponse.json({ error }, { status });
}

/** Like the redeem route: 22023 invite unusable → 400, 23505 conflict → 409. */
function redeemErrorToResponse(err: PostgrestError): NextResponse {
  if (err.code === "22023") return bad(t("invitations.inviteInvalid"));
  if (err.code === "23505") return bad(err.message, 409);
  return bad(t("invitations.signupFailed"), 500);
}

/** The personal account handle_new_user made, if it made both rows. */
async function personalAccountId(db: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const profile = await db
      .from("profiles")
      .select("account_id")
      .eq("user_id", userId)
      .maybeSingle();
    const accountId = (profile.data as { account_id: string } | null)?.account_id;
    if (profile.error || !accountId) return null;
    const account = await db
      .from("accounts")
      .select("id")
      .eq("id", accountId)
      .eq("owner_user_id", userId)
      .maybeSingle();
    return !account.error && account.data ? accountId : null;
  } catch (err) {
    console.error("[invite-signup] bootstrap check error:", (err as Error)?.message);
    return null;
  }
}

/**
 * Undo a user this request just created. accounts.owner_user_id is
 * ON DELETE RESTRICT, so their (brand-new, empty) personal account goes
 * first; the profile cascades with it.
 */
async function deleteNewUser(db: SupabaseClient, userId: string): Promise<void> {
  const acc = await db.from("accounts").delete().eq("owner_user_id", userId);
  if (acc.error) {
    console.error("[invite-signup] delete personal account error:", userId, acc.error.message);
  }
  const del = await db.auth.admin.deleteUser(userId);
  if (del.error) {
    console.error("[invite-signup] deleteUser error:", userId, del.error.message);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`invite-signup:${ip}`, RATE_LIMITS.invitationRedeem);
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token || typeof token !== "string") return bad(t("invitations.missingToken"));

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad(t("common.invalidJson"));
  }
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const fullName = typeof raw.full_name === "string" ? raw.full_name.trim() : "";
  if (!fullName || fullName.length > MAX_NAME_LEN) {
    return bad(t("invitations.nameInvalid", { max: MAX_NAME_LEN }));
  }
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > MAX_EMAIL_LEN) {
    return bad(t("invitations.emailInvalid"));
  }
  const password = typeof raw.password === "string" ? raw.password : "";
  if (password.length < MIN_PASSWORD) {
    return bad(t("invitations.passwordTooShort", { min: MIN_PASSWORD }));
  }

  // Same call as the peek route: the invite must be live right now.
  const supabase = await createClient();
  const peek = await supabase.rpc("peek_invitation", {
    p_token_hash: hashInviteToken(token),
  });
  if (peek.error) {
    console.error("[invite-signup] peek rpc error:", peek.error.message);
    return bad(t("invitations.signupFailed"), 500);
  }
  if ((peek.data as { ok?: boolean } | null)?.ok !== true) {
    return bad(t("invitations.inviteInvalid"));
  }

  const db = supabaseAdmin();
  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    if (error && isEmailTaken(error)) return bad(t("invitations.emailExists"), 409);
    console.error("[invite-signup] createUser error:", error?.message);
    return bad(t("invitations.signupFailed"), 500);
  }
  const userId = data.user.id;

  // handle_new_user swallows its own errors; redeem needs the profile.
  if (!(await personalAccountId(db, userId))) {
    console.error("[invite-signup] signup trigger left no profile/account for", userId);
    await deleteNewUser(db, userId);
    return bad(t("invitations.signupFailed"), 500);
  }

  const asUser = createStatelessClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const signIn = await asUser.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session) {
    console.error("[invite-signup] sign-in error for", userId, signIn.error?.message);
    await deleteNewUser(db, userId);
    return bad(t("invitations.signupFailed"), 500);
  }

  const redeem = await asUser.rpc("redeem_invitation", {
    p_token_hash: hashInviteToken(token),
  });
  if (redeem.error) {
    console.error("[invite-signup] redeem error for", userId, redeem.error.code, redeem.error.message);
    await deleteNewUser(db, userId);
    return redeemErrorToResponse(redeem.error);
  }

  return NextResponse.json({ ok: true });
}
