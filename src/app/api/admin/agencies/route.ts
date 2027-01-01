// /api/admin/agencies (platform admin only, service role)
//
// GET  → { agencies: AgencyRow[] }: what agency_list() says, with each agency's own account
// POST { name, email, phone? } → 201 { accountId, email, password, loginUrl }

import { NextResponse } from "next/server";

import { authorizePlatform, listClients } from "@/lib/admin/clients";
import { createLogin } from "@/lib/admin/create-login";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function GET() {
  try {
    const auth = await authorizePlatform(true);
    if (auth instanceof Response) return auth;
    const [{ data, error }, homes] = await Promise.all([auth.db.rpc("agency_list"), listClients(auth.db, auth.userId, { homes: true })]);
    if (error) {
      console.error("[GET /api/admin/agencies] load error:", error);
      return NextResponse.json({ error: t("admin.loadFailed") }, { status: 500 });
    }
    return NextResponse.json({
      agencies: (data as { ownerId: string | null }[]).map((g) => ({ ...g, home: homes.find((h) => h.ownerUserId === g.ownerId) ?? null })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorizePlatform();
    if (auth instanceof Response) return auth;
    const { db } = auth;
    const made = await createLogin(db, request, async (accountId, userId, name) => {
      const { data: agency, error } = await db.from("agencies").insert({ name }).select("id").single();
      if (error) return false;
      const results = await Promise.all([
        db.from("agency_members").insert({ user_id: userId, agency_id: agency.id, role: "owner" }),
        db.from("accounts").update({ agency_id: agency.id }).eq("id", accountId),
      ]);
      if (results.every((r) => !r.error)) return true;
      await db.from("agencies").delete().eq("id", agency.id);
      return false;
    });
    return made instanceof Response ? made : NextResponse.json(made, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
