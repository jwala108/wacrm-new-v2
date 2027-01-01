// POST /api/account/password { current, password? , email? } → 200 { ok: true }
//
// A client changes their own password, the platform's owner also the email
// (mayChangeOwn). Everyone else asks the level above. The change signs them out
// everywhere.

import { createClient as plainClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { changeLogin, mayChangeOwn } from "@/lib/admin/change-login";
import { isEmail } from "@/lib/admin/email";
import { requireUser } from "@/lib/admin/platform-admin";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const t = getT("Api");

/** Same floor as in src/components/settings/login-card.tsx. */
const MIN_PASSWORD = 8;

export async function POST(request: Request) {
  try {
    const auth = await requireUser();
    const limit = await checkRateLimit(`own-login:${auth.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const may = await mayChangeOwn(auth.db, auth.userId);
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const password = typeof body.password === "string" ? body.password : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!may || (email && may !== "all")) throw new ForbiddenError();
    if (!email && password.length < MIN_PASSWORD) {
      return NextResponse.json({ error: t("account.password.tooShort", { min: MIN_PASSWORD }) }, { status: 400 });
    }
    if (email && !isEmail(email)) return NextResponse.json({ error: t("admin.emailInvalid") }, { status: 400 });

    const { data, error } = await auth.db.auth.admin.getUserById(auth.userId);
    if (error) throw error;
    // A client of its own: this sign-in must not touch the caller's cookies.
    const check = await plainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    }).auth.signInWithPassword({ email: data.user.email ?? "", password: typeof body.current === "string" ? body.current : "" });
    if (check.error) return NextResponse.json({ error: t("account.wrongPassword") }, { status: 403 });

    return (await changeLogin(auth.db, auth.userId, auth.userId, email ? { email } : { password })) ?? NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
