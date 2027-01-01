// POST { packageId, accounts, check? } gives several clients one package.
// check: true changes nothing and answers { use }: what runs now and would stop.
// Otherwise → { done, failed }: how many clients.

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { addUse, agencyPackages, applyPackage } from "@/lib/admin/packages";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "packages");
    if (auth instanceof Response) return auth;
    const { db, agency, userId } = auth;
    const t = getT("Api");
    const body = (await request.json().catch(() => null)) as { packageId?: unknown; accounts?: unknown; check?: unknown } | null;
    const wanted = Array.isArray(body?.accounts) ? body.accounts : [];
    if (!wanted.length || wanted.length > 200 || !wanted.every(isUuid)) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    const [packages, accounts] = await Promise.all([
      agencyPackages(db, agency.id),
      db.from("accounts").select("id").eq("agency_id", agency.id).in("id", wanted),
    ]);
    if (accounts.error) throw accounts.error;
    const pkg = packages.find((p) => p.id === body?.packageId);
    if (!pkg) return NextResponse.json({ error: t("admin.packageNotFound") }, { status: 404 });
    const ids = accounts.data.map((a) => a.id as string);

    if (body?.check === true) {
      const use = await addUse(db, ids);
      return NextResponse.json({
        use: Object.fromEntries(Object.entries(use).filter(([f]) => pkg.features[f as keyof typeof pkg.features] === "off")),
      });
    }

    let done = 0;
    // One after the other: each locks its account and writes to its history.
    for (const id of ids) {
      try {
        await applyPackage(db, userId, id, pkg);
        done += 1;
      } catch (err) {
        console.error("[packages/apply]", id, err);
      }
    }
    return NextResponse.json({ done, failed: wanted.length - done });
  } catch (err) {
    return toErrorResponse(err);
  }
}
