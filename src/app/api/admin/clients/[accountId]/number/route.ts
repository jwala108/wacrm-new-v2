// GET /api/admin/clients/:accountId/number → PhoneHealth: the WhatsApp number
// as Meta has it right now, asked when a row of the list is opened.

import { NextResponse } from "next/server";

import { authorizeAgency, authorizePlatform } from "@/lib/admin/clients";
import { isPlatformAdmin, requireUser } from "@/lib/admin/platform-admin";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { accountPhoneHealth } from "@/lib/whatsapp/account-health";

export async function GET(_request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    // The platform's owner need not work in an agency. Staff too, for the clients they may open.
    const { db, userId } = await requireUser();
    const platform = await isPlatformAdmin(db, userId);
    const auth = platform ? await authorizePlatform(true) : await authorizeAgency(false, true);
    if (auth instanceof Response) return auth;
    const { accountId } = await params;
    const may = isUuid(accountId) && (
      platform || (await auth.db.rpc("agency_access", { p_user: auth.userId, p_account: accountId })).data);
    if (!may) return NextResponse.json({ error: getT("Api.admin")("clientNotFound") }, { status: 404 });
    return NextResponse.json(await accountPhoneHealth(auth.db, accountId), { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
