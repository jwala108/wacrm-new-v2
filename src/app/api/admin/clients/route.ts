// ============================================================
// /api/admin/clients (platform admin only, service role)
//
// GET  → { clients: AdminClientRow[] }
// POST { name, email } → 201 { accountId, email, password, loginUrl }
//
// The temporary password is returned once here and never stored or
// logged; the user must change it on first login.
// ============================================================

import { NextResponse } from "next/server";

import { authorizeAdmin, listClients } from "@/lib/admin/clients";
import { generateTempPassword } from "@/lib/admin/temp-password";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { siteBaseUrl } from "@/lib/site-url";

const t = getT("Api");

const MAX_NAME_LEN = 80;
const MAX_EMAIL_LEN = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  try {
    const auth = await authorizeAdmin();
    if (auth instanceof Response) return auth;
    try {
      return NextResponse.json({ clients: await listClients(auth.db, auth.userId) });
    } catch (err) {
      console.error("[GET /api/admin/clients] load error:", err);
      return NextResponse.json({ error: t("admin.loadFailed") }, { status: 500 });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

function isEmailTaken(error: { message?: string; code?: string }): boolean {
  return (
    error.code === "email_exists" ||
    /already (been )?registered|already exists/i.test(error.message ?? "")
  );
}

export async function POST(request: Request) {
  try {
    const auth = await authorizeAdmin();
    if (auth instanceof Response) return auth;
    const { db } = auth;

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
    if (!EMAIL_RE.test(email) || email.length > MAX_EMAIL_LEN) {
      return NextResponse.json({ error: t("admin.emailInvalid") }, { status: 400 });
    }

    const password = generateTempPassword();
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: name },
      app_metadata: { must_change_password: true },
    });
    if (error || !data.user) {
      if (error && isEmailTaken(error)) {
        return NextResponse.json({ error: t("admin.emailExists") }, { status: 409 });
      }
      console.error("[POST /api/admin/clients] createUser error:", error?.message);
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
      console.error("[POST /api/admin/clients] bootstrap check error:", err);
    }

    if (!accountId) {
      console.error("[POST /api/admin/clients] signup trigger left no profile/account for", userId);
      const del = await db.auth.admin.deleteUser(userId);
      if (del.error) {
        console.error("[POST /api/admin/clients] deleteUser error:", del.error.message);
      }
      return NextResponse.json({ error: t("admin.createFailed") }, { status: 500 });
    }

    return NextResponse.json(
      { accountId, email, password, loginUrl: `${siteBaseUrl(request)}/login` },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
