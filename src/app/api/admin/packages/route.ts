// The agency's packages (its owner and admins).
// GET → { packages: (Package & { clients })[] }; clients: the ids of who has it.
// PUT { id?, name, features, hidden, labels } → 200 { id }; without an id it makes a new one.
//     Clients that have the package keep what they have until it is applied again.
// DELETE ?id= → 200; its clients keep their features.

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { agencyPackages } from "@/lib/admin/packages";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { readSetup } from "@/lib/features/setup";
import { getT } from "@/lib/i18n/translate";

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true, "packages");
    if (auth instanceof Response) return auth;
    const [packages, accounts] = await Promise.all([
      agencyPackages(auth.db, auth.agency.id),
      auth.db.from("accounts").select("id, package_id").eq("agency_id", auth.agency.id).not("package_id", "is", null),
    ]);
    if (accounts.error) throw accounts.error;
    return NextResponse.json({
      packages: packages.map((p) => ({ ...p, clients: accounts.data.filter((a) => a.package_id === p.id).map((a) => a.id) })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "packages");
    if (auth instanceof Response) return auth;
    const t = getT("Api");
    const body = (await request.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
    const setup = readSetup(body);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!setup || !name || (body?.id !== undefined && !isUuid(body.id))) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    const table = auth.db.from("agency_packages");
    const { data, error } = await (body?.id
      ? table.update({ name, ...setup }).eq("id", body.id).eq("agency_id", auth.agency.id)
      : table.insert({ agency_id: auth.agency.id, name, ...setup })
    ).select("id").maybeSingle();
    if (error?.code === "23505") return NextResponse.json({ error: t("admin.packageNameTaken") }, { status: 409 });
    if (error?.code === "23514") return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    if (error) throw error;
    if (!data) return NextResponse.json({ error: t("admin.packageNotFound") }, { status: 404 });
    return NextResponse.json({ id: data.id });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "packages");
    if (auth instanceof Response) return auth;
    const id = new URL(request.url).searchParams.get("id");
    if (!isUuid(id)) return NextResponse.json({ error: getT("Api")("common.invalidRequestBody") }, { status: 400 });
    const { error } = await auth.db.from("agency_packages").delete().eq("id", id).eq("agency_id", auth.agency.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
