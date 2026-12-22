// POST /api/account/password { password } → 200 { ok: true }
//
// Sets the caller's own password and clears
// app_metadata.must_change_password (the flag a platform-admin-created
// login starts with; the middleware lets only this route and
// /set-password through while it is set). app_metadata is writable only
// with the service role, hence supabaseAdmin(). The password is never
// logged or echoed.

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
      return NextResponse.json({ error: t("failed") }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
