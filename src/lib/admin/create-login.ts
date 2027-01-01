// A new person with their own empty CRM, for the agency's clients, the
// platform's agencies and a team's new member. The password is returned once
// and never stored or logged; it stays until it is changed (change-login.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { isEmail, isEmailTaken, readPhone } from "@/lib/admin/email";
import { generateTempPassword } from "@/lib/admin/temp-password";
import { deleteNewUser } from "@/lib/auth/delete-new-user";
import { getT } from "@/lib/i18n/translate";
import { siteBaseUrl } from "@/lib/site-url";

const t = getT("Api");

const MAX_NAME_LEN = 80;

/**
 * Reads { name, email, phone? } from the request and makes the login. `onCreated`
 * finishes the set-up; when it answers false, everything is undone.
 */
export async function createLogin(
  db: SupabaseClient,
  request: Request,
  onCreated: (accountId: string, userId: string, name: string) => Promise<boolean>,
): Promise<NextResponse | { accountId: string; email: string; password: string; loginUrl: string }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: t("common.invalidJson") }, { status: 400 });
  }
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) {
    return NextResponse.json({ error: t("admin.nameRequired") }, { status: 400 });
  }
  if (name.length > MAX_NAME_LEN) {
    return NextResponse.json(
      { error: t("admin.nameTooLong", { max: MAX_NAME_LEN }) },
      { status: 400 },
    );
  }
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (!isEmail(email)) {
    return NextResponse.json({ error: t("admin.emailInvalid") }, { status: 400 });
  }

  const phone = readPhone(raw.phone);
  if (raw.phone && !phone) return NextResponse.json({ error: t("admin.phoneInvalid") }, { status: 400 });

  const password = generateTempPassword();
  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
    app_metadata: { temp_password: true },
  });
  if (error || !data.user) {
    if (error && isEmailTaken(error)) {
      return NextResponse.json({ error: t("admin.emailExists") }, { status: 409 });
    }
    console.error("[create-login] createUser error:", error?.message);
    return NextResponse.json({ error: t("admin.createFailed") }, { status: 500 });
  }
  const userId = data.user.id;

  // handle_new_user swallows its own errors: confirm it made the
  // owner profile and the account, else undo the auth user.
  let accountId: string | null = null;
  try {
    const profile = await db
      .from("profiles")
      .select("account_id")
      .eq("user_id", userId)
      .maybeSingle();
    const profileAccount = (profile.data as { account_id: string } | null)?.account_id;
    if (!profile.error && profileAccount) {
      const account = await db
        .from("accounts")
        .select("id")
        .eq("id", profileAccount)
        .eq("owner_user_id", userId)
        .maybeSingle();
      if (!account.error && account.data) accountId = profileAccount;
    }
  } catch (err) {
    console.error("[create-login] bootstrap check error:", err);
  }

  if (accountId && phone) {
    // Not worth undoing a login for; it can be added in the list.
    const { error } = await db.from("accounts").update({ contact_phone: phone }).eq("id", accountId);
    if (error) console.error("[create-login] phone error:", error);
  }
  if (accountId && !(await onCreated(accountId, userId, name))) accountId = null;

  if (!accountId) {
    console.error("[create-login] the account was not set up for", userId);
    await deleteNewUser(db, userId, "[create-login]");
    return NextResponse.json({ error: t("admin.createFailed") }, { status: 500 });
  }

  return { accountId, email, password, loginUrl: `${siteBaseUrl(request)}/login` };
}
