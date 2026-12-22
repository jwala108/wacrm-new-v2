// POST /api/admin/clients/:accountId/open (platform admin only)
// → 200 { url }
//
// One-time sign-in link as the account owner ("Open CRM"). No email is
// sent; the link is returned to the admin and never logged. Every use
// is recorded in admin_access_log, which the client can see.

import { NextResponse } from "next/server";

import { authorizeClientAction, loadActionableOwner } from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { siteBaseUrl } from "@/lib/site-url";

const t = getT("Api.admin");

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  try {
    const auth = await authorizeClientAction(params);
    if (auth instanceof Response) return auth;
    const { db, accountId, userId } = auth;

    const owner = await loadActionableOwner(db, accountId);
    if (owner instanceof Response) return owner;
    if (owner.disabledAt) {
      return NextResponse.json({ error: t("openBlocked") }, { status: 400 });
    }
    if (owner.mustChangePassword) {
      return NextResponse.json({ error: t("openPasswordPending") }, { status: 400 });
    }

    const { data, error } = await db.auth.admin.generateLink({
      type: "magiclink",
      email: owner.email,
    });
    const hashed = data?.properties?.hashed_token;
    if (error || !hashed) {
      console.error("[POST /api/admin/clients/:id/open] generateLink error:", error?.message);
      return NextResponse.json({ error: t("openFailed") }, { status: 500 });
    }

    // Log before handing out the link: no audit row, no link.
    const { error: logError } = await db
      .from("admin_access_log")
      .insert({ account_id: accountId, admin_user_id: userId });
    if (logError) {
      console.error("[POST /api/admin/clients/:id/open] access log error:", logError);
      return NextResponse.json({ error: t("openFailed") }, { status: 500 });
    }

    const url =
      `${siteBaseUrl(request)}/auth/callback?token_hash=${encodeURIComponent(hashed)}` +
      `&type=magiclink&next=${encodeURIComponent("/dashboard")}`;
    return NextResponse.json({ url });
  } catch (err) {
    return toErrorResponse(err);
  }
}
