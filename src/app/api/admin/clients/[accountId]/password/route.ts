// POST /api/admin/clients/:accountId/password (agency owner or admin)
//
// New temporary password for the account owner, forced change on next
// login. → 200 { email, password, loginUrl }. Returned once, never
// stored or logged.

import { NextResponse } from "next/server";

import { authorizeClientAction, loadActionableOwner } from "@/lib/admin/clients";
import { generateTempPassword } from "@/lib/admin/temp-password";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { crmUrl } from "@/lib/admin/crm-url";

const t = getT("Api.admin");

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  try {
    const auth = await authorizeClientAction(params);
    if (auth instanceof Response) return auth;
    const owner = await loadActionableOwner(auth.db, auth.accountId);
    if (owner instanceof Response) return owner;

    const password = generateTempPassword();
    const { error } = await auth.db.auth.admin.updateUserById(owner.userId, {
      password,
      app_metadata: { must_change_password: true },
    });
    if (error) {
      console.error("[POST /api/admin/clients/:id/password] update error:", error.message);
      return NextResponse.json({ error: t("resetFailed") }, { status: 500 });
    }

    return NextResponse.json({
      email: owner.email,
      password,
      loginUrl: `${await crmUrl(request, auth.db, auth.accountId)}/login`,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
