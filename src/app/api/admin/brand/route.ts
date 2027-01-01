// The agency's own name, logo and domain: what its clients see where they
// have no brand of their own (agency owner or admin).
// GET → { name, logo, domain: { domain, is_ok } | null }
// PUT { name, logo } → 200

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true);
    if (auth instanceof Response) return auth;
    const { data, error } = await auth.db
      .from("agencies").select("brand_name, brand_logo, domain, domain_ok").eq("id", auth.agency.id).single();
    if (error) throw error;
    return NextResponse.json({
      name: data.brand_name ?? "",
      logo: data.brand_logo,
      domain: data.domain && { domain: data.domain, is_ok: data.domain_ok },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "brand");
    if (auth instanceof Response) return auth;
    const body = (await request.json().catch(() => null)) as { name?: unknown; logo?: unknown } | null;
    const logo = body?.logo ?? null;
    if (typeof body?.name !== "string" || (logo !== null && typeof logo !== "string")) {
      return NextResponse.json({ error: getT("Api")("common.invalidRequestBody") }, { status: 400 });
    }
    const { error } = await auth.db.from("agencies").update({
      brand_name: body.name.trim() || null,
      brand_logo: logo,
      brand_logo_at: logo && new Date().toISOString(),
    }).eq("id", auth.agency.id);
    // The table checks the length and that the logo is a picture.
    if (error?.code === "23514") return NextResponse.json({ error: getT("Api")("common.invalidRequestBody") }, { status: 400 });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
