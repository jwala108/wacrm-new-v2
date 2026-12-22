// POST /api/account/password { password } → 200 { ok: true }
//
// Sets the caller's own password and clears
// app_metadata.must_change_password (the flag a platform-admin-created
// login starts with; the middleware lets only this route and
// /set-password through while it is set). app_metadata is writable only
// with the service role, hence supabaseAdmin(). The password is never
// logged or echoed.
//
// Only for that forced first-login change: 403 unless the flag is set.
// Everyone else changes their password in Settings as before. Supabase
// 4xx auth errors (weak password, same password, ...) answer 400 with
// Supabase's message; anything else is 500.

import { NextResponse } from "next/server";

import { toErrorResponse, UnauthorizedError } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import { createClient } from "@/lib/supabase/server";

const t = getT("Api.account.password");

/** Same floor as MIN_PASSWORD in src/components/settings/password-form.tsx. */
const MIN_PASSWORD = 8;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new UnauthorizedError();
    if (user.app_metadata?.must_change_password !== true) {
      return NextResponse.json({ error: t("notRequired") }, { status: 403 });
    }

    const body: unknown = await request.json().catch(() => null);
    const password =
      body && typeof body === "object" ? (body as { password?: unknown }).password : undefined;
    if (typeof password !== "string" || password.length < MIN_PASSWORD) {
      return NextResponse.json(
        { error: t("tooShort", { min: MIN_PASSWORD }) },
        { status: 400 },
      );
    }

    const { error } = await supabaseAdmin().auth.admin.updateUserById(user.id, {
      password,
      app_metadata: { must_change_password: false },
    });
    if (error) {
      console.error("[POST /api/account/password] update error:", error.message);
      const status = (error as { status?: number }).status;
      if (typeof status === "number" && status >= 400 && status < 500 && error.message) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({ error: t("failed") }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
