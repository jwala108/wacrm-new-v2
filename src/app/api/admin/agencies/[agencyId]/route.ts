// PATCH /api/admin/agencies/:agencyId { blocked: boolean } (platform admin only)
//
// A blocked agency can no longer open or change its clients. The clients
// keep working.

import { NextResponse } from "next/server";

import { authorizePlatform } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function PATCH(request: Request, { params }: { params: Promise<{ agencyId: string }> }) {
  try {
    const auth = await authorizePlatform();
    if (auth instanceof Response) return auth;
    const { agencyId } = await params;
    const body = (await request.json().catch(() => null)) as { blocked?: unknown } | null;
    if (!isUuid(agencyId) || typeof body?.blocked !== "boolean") {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    const { data: mine } = await auth.db
      .from("agency_members").select("agency_id").eq("user_id", auth.userId).maybeSingle();
    if (mine?.agency_id === agencyId) {
      return NextResponse.json({ error: t("admin.protectedAccount") }, { status: 400 });
    }
    const { error } = await auth.db
      .from("agencies")
      .update({ disabled_at: body.blocked ? new Date().toISOString() : null })
      .eq("id", agencyId);
    if (error) throw error;
    return NextResponse.json({ blocked: body.blocked });
  } catch (err) {
    return toErrorResponse(err);
  }
}
