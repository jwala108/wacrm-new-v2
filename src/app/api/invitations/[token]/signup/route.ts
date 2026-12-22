// ============================================================
// POST /api/invitations/[token]/signup
//
// Public. Public sign-up is switched off in Supabase, so the
// browser's `auth.signUp` fails for everyone; a visitor holding a
// live team invite gets their login here instead, through the admin
// API (which ignores that switch). The email is marked confirmed:
// the invite link itself is the proof the inviter wanted them in.
// The client then signs in and redeems at /join/<token>.
//
// Body: { full_name, email, password } → { ok: true }
//   - 400 invalid body / invite not_found, expired or used
//   - 409 email already registered
//   - 429 rate limited (per IP, same budget as redeem)
//
// The password is never logged.
// ============================================================

import { NextResponse } from "next/server";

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

  const { data, error } = await supabaseAdmin().auth.admin.createUser({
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

  return NextResponse.json({ ok: true });
}
