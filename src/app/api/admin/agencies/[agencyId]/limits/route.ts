// What one agency may have at all (platform admin only).
// GET → { features, panel, use }; use: what runs now in its clients together.
// PUT { features, panel } → 200; both lists are complete.

import { NextResponse } from "next/server";

import { authorizePlatform } from "@/lib/admin/clients";
import { addUse } from "@/lib/admin/packages";
import { PANEL_PARTS } from "@/lib/admin/panel";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { readSetup } from "@/lib/features/setup";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

type Params = { params: Promise<{ agencyId: string }> };

async function authorize(params: Params["params"], read: boolean) {
  const auth = await authorizePlatform(read);
  if (auth instanceof Response) return auth;
  const { agencyId } = await params;
  const { data, error } = isUuid(agencyId)
    ? await auth.db.from("agencies").select("id, limits, panel").eq("id", agencyId).maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  return data ? { ...auth, agency: data } : NextResponse.json({ error: t("common.notFound") }, { status: 404 });
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const auth = await authorize(params, true);
    if (auth instanceof Response) return auth;
    const { data, error } = await auth.db.from("accounts").select("id").eq("agency_id", auth.agency.id);
    if (error) throw error;
    return NextResponse.json({
      features: auth.agency.limits,
      panel: auth.agency.panel,
      use: await addUse(auth.db, data.map((a) => a.id)),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    const auth = await authorize(params, false);
    if (auth instanceof Response) return auth;
    const body = (await request.json().catch(() => null)) as { features?: unknown; panel?: Record<string, unknown> } | null;
    const setup = readSetup({ features: body?.features, hidden: [] });
    if (!setup || !body?.panel) return NextResponse.json({ error: t("common.invalidJson") }, { status: 400 });
    const panel = Object.fromEntries(PANEL_PARTS.flatMap((p) => {
      const state = body.panel![p];
      return state === "hidden" || state === "off" ? [[p, state]] : [];
    }));
    const { error } = await auth.db.rpc("set_agency_limits", {
      p_actor: auth.userId, p_agency: auth.agency.id, p_limits: setup.features, p_panel: panel,
    });
    if (error?.code === "42501") return NextResponse.json({ error: t("admin.protectedAccount") }, { status: 400 });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
