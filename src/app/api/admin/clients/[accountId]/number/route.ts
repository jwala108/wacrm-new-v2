// GET /api/admin/clients/:accountId/number → PhoneHealth: the WhatsApp number
// as Meta has it right now, asked when a row of the list is opened.

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { isPlatformAdmin } from "@/lib/admin/platform-admin";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { accountPhoneHealth } from "@/lib/whatsapp/account-health";

export async function GET(_request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    // Staff too, for the clients they may open.
    const auth = await authorizeAgency(false, true);
    if (auth instanceof Response) return auth;
    const { accountId } = await params;
    const may = isUuid(accountId) && (
      (await auth.db.rpc("agency_access", { p_user: auth.userId, p_account: accountId })).data
      || (await isPlatformAdmin(auth.db, auth.userId)));
    if (!may) return NextResponse.json({ error: getT("Api.admin")("clientNotFound") }, { status: 404 });
    return NextResponse.json(await accountPhoneHealth(auth.db, accountId), { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
