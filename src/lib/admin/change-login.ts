// The one way a login changes: by the level above it, or a password by its own
// person where mayChangeOwn() says so. Supabase Auth itself refuses every other change (guard_login(), migration 204), which also ends
// the person's sessions, writes the history and keeps profiles.email equal.

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { isEmail, isEmailTaken } from "@/lib/admin/email";
import { isPlatformAdmin } from "@/lib/admin/platform-admin";
import { generateTempPassword } from "@/lib/admin/temp-password";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

/** What people may change of their own login. Everything else is for the level above. */
export type OwnLogin = "all" | "password" | null;

/**
 * The platform's owner has nobody above them: all. A client: the password.
 * People of an agency and a team: nothing, so far.
 */
export async function mayChangeOwn(db: SupabaseClient, userId: string): Promise<OwnLogin> {
  const [platform, agency, account] = await Promise.all([
    isPlatformAdmin(db, userId),
    db.from("agency_members").select("user_id").eq("user_id", userId).maybeSingle(),
    db.from("accounts").select("id").eq("owner_user_id", userId).maybeSingle(),
  ]);
  if (platform) return "all";
  if (agency.error || account.error) throw agency.error ?? account.error;
  return account.data && !agency.data ? "password" : null;
}

/** The new password is never logged and never stored in the clear. */
export async function changeLogin(
  db: SupabaseClient,
  actor: string,
  userId: string,
  change: { password: string } | { email: string },
): Promise<NextResponse | null> {
  const permit = await db.from("login_permits").upsert({
    user_id: userId, actor_id: actor, expires_at: new Date(Date.now() + 30_000).toISOString(),
  });
  if (permit.error) throw permit.error;
  const { error } = await db.auth.admin.updateUserById(userId, "email" in change
    ? { ...change, email_confirm: true }
    : { ...change, app_metadata: { temp_password: actor !== userId } });
  // guard_login() uses the permit up, but not when nothing really changed.
  const gone = await db.from("login_permits").delete().eq("user_id", userId);
  if (gone.error) console.error("[changeLogin] permit left:", gone.error.message);
  if (!error) return null;
  if (isEmailTaken(error)) return NextResponse.json({ error: t("admin.emailExists") }, { status: 409 });
  console.error("[changeLogin] update error:", error.message);
  return NextResponse.json({ error: t("admin.resetFailed") }, { status: 500 });
}

export interface LoginChange {
  action: "password" | "email";
  by: string | null;
  from?: string;
  to?: string;
  at: string;
}

/** GET → { email, lastLoginAt, history: LoginChange[] } */
export async function readLogin(db: SupabaseClient, userId: string): Promise<NextResponse> {
  const [{ data, error }, log] = await Promise.all([
    db.auth.admin.getUserById(userId),
    db.from("team_activity").select("action, actor_name, detail, created_at")
      .in("action", ["password", "email"]).eq("detail->>userId", userId).order("created_at", { ascending: false }).limit(5),
  ]);
  if (error || log.error) throw error ?? log.error;
  return NextResponse.json({
    email: data.user.email ?? "",
    lastLoginAt: data.user.last_sign_in_at ?? null,
    history: log.data.map((r): LoginChange => ({
      action: r.action, by: r.actor_name, from: r.detail.from, to: r.detail.to, at: r.created_at,
    })),
  });
}

/**
 * POST { email } changes the email → { email }.
 * POST {} makes a new password → { email, password, loginUrl }, shown once.
 */
export async function postLogin(
  request: Request,
  { db, actor, userId, home }: { db: SupabaseClient; actor: string; userId: string; home: () => Promise<string> },
): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  if (body && "email" in body) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!isEmail(email)) return NextResponse.json({ error: t("admin.emailInvalid") }, { status: 400 });
    return (await changeLogin(db, actor, userId, { email })) ?? NextResponse.json({ email });
  }
  const password = generateTempPassword();
  const failed = await changeLogin(db, actor, userId, { password });
  if (failed) return failed;
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error) throw error;
  return NextResponse.json({ email: data.user.email ?? "", password, loginUrl: `${await home()}/login` });
}
