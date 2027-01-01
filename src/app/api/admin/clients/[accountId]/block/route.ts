// POST /api/admin/clients/:accountId/block { blocked } → 200 { blocked }
// (agency owner or admin, or the platform)

import { NextResponse } from "next/server";

import { authorizeClientAction, setAccountBlocked } from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function POST(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const auth = await authorizeClientAction(params);
    if (auth instanceof Response) return auth;
    const blocked = ((await request.json().catch(() => null)) as { blocked?: unknown } | null)?.blocked;
    if (typeof blocked !== "boolean") {
      return NextResponse.json({ error: t("admin.blockedInvalid") }, { status: 400 });
    }
    try {
      await setAccountBlocked(auth.db, auth.userId, auth.accountId, blocked);
    } catch (err) {
      console.error("[POST /api/admin/clients/:id/block]", err);
      return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
    }
    return NextResponse.json({ blocked });
  } catch (err) {
    return toErrorResponse(err);
  }
}
