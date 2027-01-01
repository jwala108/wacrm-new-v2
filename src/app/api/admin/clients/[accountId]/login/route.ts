// The login of an account's owner: a client's for its agency, an agency's or
// any client's for the platform. See change-login.ts for what goes in and out.

import { readLogin, postLogin } from "@/lib/admin/change-login";
import { authorizeClientAction, loadActionableOwner } from "@/lib/admin/clients";
import { crmUrl } from "@/lib/admin/crm-url";
import { toErrorResponse } from "@/lib/auth/account";

type Params = { params: Promise<{ accountId: string }> };

async function authorize(params: Params["params"]) {
  const auth = await authorizeClientAction(params);
  if (auth instanceof Response) return auth;
  const owner = await loadActionableOwner(auth.db, auth.accountId);
  return owner instanceof Response ? owner : { ...auth, owner };
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const auth = await authorize(params);
    return auth instanceof Response ? auth : await readLogin(auth.db, auth.owner);
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const auth = await authorize(params);
    if (auth instanceof Response) return auth;
    return await postLogin(request, {
      db: auth.db, actor: auth.userId, userId: auth.owner, home: () => crmUrl(request, auth.db, auth.accountId),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
