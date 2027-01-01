// A member's login, for the admins above them. See change-login.ts for what
// goes in and out.

import { authorizeMemberLogin } from "@/lib/account/managed-member";
import { readLogin, postLogin } from "@/lib/admin/change-login";
import { crmUrl } from "@/lib/admin/crm-url";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { NextResponse } from "next/server";

type Params = { params: Promise<{ userId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const auth = await authorizeMemberLogin(params);
    return auth instanceof Response ? auth : await readLogin(auth.db, auth.userId);
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const auth = await authorizeMemberLogin(params);
    if (auth instanceof Response) return auth;
    // Their password would open what the admin may not use.
    const more = await auth.db.rpc("has_more_access", { p_actor: auth.ctx.userId, p_user: auth.userId });
    if (more.error) throw more.error;
    if (more.data) return NextResponse.json({ error: getT("Api")("account.members.moreAccess") }, { status: 403 });
    return await postLogin(request, {
      db: auth.db, actor: auth.ctx.userId, userId: auth.userId, home: () => crmUrl(request, auth.db, auth.ctx.accountId),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
