// A member's login, for the admins above them. See change-login.ts for what
// goes in and out.

import { authorizeMemberLogin } from "@/lib/account/managed-member";
import { readLogin, postLogin } from "@/lib/admin/change-login";
import { crmUrl } from "@/lib/admin/crm-url";
import { toErrorResponse } from "@/lib/auth/account";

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
    return await postLogin(request, {
      db: auth.db, actor: auth.ctx.userId, userId: auth.userId, home: () => crmUrl(request, auth.db, auth.ctx.accountId),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
