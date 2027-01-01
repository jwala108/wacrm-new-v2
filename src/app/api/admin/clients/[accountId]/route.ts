// PATCH /api/admin/clients/:accountId { phone }: whom to call; "" takes it away.

import { NextResponse } from "next/server";

import { authorizeClientAction } from "@/lib/admin/clients";
import { readPhone } from "@/lib/admin/email";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

export async function PATCH(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const auth = await authorizeClientAction(params, false);
    if (auth instanceof Response) return auth;
    const raw = ((await request.json().catch(() => null)) as { phone?: unknown } | null)?.phone;
    const phone = readPhone(raw);
    if (!phone && raw !== "") return NextResponse.json({ error: getT("Api.admin")("phoneInvalid") }, { status: 400 });
    const { error } = await auth.db.from("accounts").update({ contact_phone: phone }).eq("id", auth.accountId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
