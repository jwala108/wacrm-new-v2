// POST /api/account/members/[userId]/password { way: 'temp' | 'email' }
//
// temp  → 200 { password, loginUrl }: shown once, never stored or logged;
//         the member must choose their own at the next sign-in.
// email → 200 {}: the old password stops working and Supabase sends a
//         link to choose a new one.
// Either way the new password signs the member out on every device.

import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { logTeam } from "@/lib/account/log-team";
import { authorizeMemberLogin } from "@/lib/account/managed-member";
import { crmUrl } from "@/lib/admin/crm-url";
import { generateTempPassword } from "@/lib/admin/temp-password";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { siteBaseUrl } from "@/lib/site-url";

const t = getT("Api");

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const auth = await authorizeMemberLogin(params);
    if (auth instanceof Response) return auth;

    const body = (await request.json().catch(() => null)) as { way?: unknown } | null;
    const way = body?.way;
    if (way !== "temp" && way !== "email") {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }

    const password = generateTempPassword();
    const { error } = await auth.db.auth.admin.updateUserById(auth.userId, {
      password,
      app_metadata: { must_change_password: way === "temp" },
    });
    if (error) {
      console.error("[reset member password] update error:", error.message);
      return NextResponse.json({ error: t("account.members.resetFailed") }, { status: 500 });
    }
    await logTeam(auth.ctx.accountId, auth.ctx.userId, "Access", "password", { member: auth.name });

    if (way === "temp") {
      return NextResponse.json({ password, loginUrl: `${await crmUrl(request, auth.db, auth.ctx.accountId)}/login` });
    }

    // Not the caller's cookie client: that one ties the link to the
    // caller's browser. The page reads the session from the address.
    const plain = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false } },
    );
    const sent = await plain.auth.resetPasswordForEmail(auth.email, {
      redirectTo: `${siteBaseUrl(request)}/reset-password`,
    });
    if (sent.error) {
      console.error("[reset member password] email error:", sent.error.message);
      return NextResponse.json({ error: t("account.members.emailFailed") }, { status: 502 });
    }
    return NextResponse.json({});
  } catch (err) {
    return toErrorResponse(err);
  }
}
