// ============================================================
// /api/admin/clients (people of an agency, service role)
//
// GET  → { agency, clients: AdminClientRow[] }
// POST { name, email } → 201 { accountId, email, password, loginUrl } (agency owner and admins)
//
// The temporary password is returned once here and never stored or
// logged; the user must change it on first login.
// ============================================================

import { NextResponse } from "next/server";

import { authorizeAgency, listClients } from "@/lib/admin/clients";
import { createLogin } from "@/lib/admin/create-login";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function GET() {
  try {
    const auth = await authorizeAgency(false);
    if (auth instanceof Response) return auth;
    try {
      return NextResponse.json({ agency: auth.agency, clients: await listClients(auth.db, auth.userId) });
    } catch (err) {
      console.error("[GET /api/admin/clients] load error:", err);
      return NextResponse.json({ error: t("admin.loadFailed") }, { status: 500 });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency();
    if (auth instanceof Response) return auth;
    const made = await createLogin(auth.db, request, async (accountId) => {
      const { error } = await auth.db.from("accounts").update({ agency_id: auth.agency.id }).eq("id", accountId);
      return !error;
    });
    return made instanceof Response ? made : NextResponse.json(made, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
