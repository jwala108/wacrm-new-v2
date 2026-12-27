// POST { packageId, accounts, check? } gives several clients one package.
// check: true changes nothing and answers { use }: what runs now and would stop.
// Otherwise → { done, failed }: how many clients.

import { NextResponse } from "next/server";

import { authorizeAgency } from "@/lib/admin/clients";
import { agencyPackages, applyPackage } from "@/lib/admin/packages";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

type Use = Record<string, { on?: number; people?: number }>;

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency();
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
      const off = Object.keys(pkg.features).filter((f) => pkg.features[f as keyof typeof pkg.features] === "off");
      const uses = await Promise.all(ids.map((id) => db.rpc("feature_use", { p_account: id })));
      const sum: Use = {};
      for (const { data, error } of uses) {
        if (error) throw error;
        for (const f of off) {
          const now = (data as Use)[f];
          if (now) sum[f] = { on: (sum[f]?.on ?? 0) + (now.on ?? 0), people: (sum[f]?.people ?? 0) + (now.people ?? 0) };
        }
      }
      return NextResponse.json({ use: sum });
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
