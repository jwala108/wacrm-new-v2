// PATCH /api/admin/agencies/:agencyId (platform admin only)
//   { blocked: boolean }: the people of a blocked agency can no longer sign in,
//     so they open and change no client either. The clients keep working.
//   { planId, clientLimit, paidUntil }: what it may have, by hand. Null for the
//     limit leaves it to the plan; null for the date means nothing to pay.

import { NextResponse } from "next/server";

import { authorizePlatform, callerAccountId, setAccountBlocked } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

function readPlan(body: Record<string, unknown>) {
  const { planId, clientLimit, paidUntil } = body;
  const okLimit = clientLimit === null || (Number.isInteger(clientLimit) && (clientLimit as number) >= 0);
  const okDate = paidUntil === null || (typeof paidUntil === "string" && !Number.isNaN(Date.parse(paidUntil)));
  if (!okLimit || !okDate || (planId !== null && !isUuid(planId))) return null;
  return { plan_id: planId, client_limit: clientLimit, paid_until: paidUntil };
}

export async function PATCH(request: Request, { params }: { params: Promise<{ agencyId: string }> }) {
  try {
    const auth = await authorizePlatform();
    if (auth instanceof Response) return auth;
    const { agencyId } = await params;
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const values = typeof body.blocked === "boolean"
      ? { disabled_at: body.blocked ? new Date().toISOString() : null }
      : readPlan(body);
    if (!isUuid(agencyId) || !values) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    if ("disabled_at" in values) {
      const { data: mine } = await auth.db
        .from("agency_members").select("agency_id").eq("user_id", auth.userId).maybeSingle();
      if (mine?.agency_id === agencyId) {
        return NextResponse.json({ error: t("admin.protectedAccount") }, { status: 400 });
      }
    }
    const { error } = await auth.db.from("agencies").update(values).eq("id", agencyId);
    if (error) throw error;
    if (typeof body.blocked === "boolean") {
      const { data: owner } = await auth.db
        .from("agency_members").select("user_id").eq("agency_id", agencyId).eq("role", "owner").maybeSingle();
      const home = owner && (await callerAccountId(auth.db, owner.user_id));
      if (home) await setAccountBlocked(auth.db, auth.userId, home, body.blocked, true);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
