// ============================================================
// /api/admin/clients (people of an agency, service role)
//
// GET ?agency=: for the platform's owner, the clients of that agency → { clients }
// GET  → { agency, clients: AdminClientRow[], plan, packages, packageOf }
//        plan, packages and packageOf (account → package) are null for staff.
// POST { name, email, phone?, packageId?, copyFrom? }
//      → 201 { accountId, email, password, loginUrl, setupFailed } (agency owner and admins)
//
// The temporary password is returned once here and never stored or
// logged.
// ============================================================

import { NextResponse } from "next/server";

import { authorizeAgency, authorizePlatform, listClients } from "@/lib/admin/clients";
import { createLogin } from "@/lib/admin/create-login";
import { crmUrl } from "@/lib/admin/crm-url";
import { agencyPackages, applyPackage } from "@/lib/admin/packages";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function GET(request: Request) {
  try {
    const of = new URL(request.url).searchParams.get("agency");
    if (of) {
      const auth = await authorizePlatform(true);
      if (auth instanceof Response) return auth;
      if (!isUuid(of)) return NextResponse.json({ error: t("common.notFound") }, { status: 404 });
      return NextResponse.json({ clients: await listClients(auth.db, auth.userId, { agency: of }) });
    }
    const auth = await authorizeAgency(false, true);
    if (auth instanceof Response) return auth;
    const { db, agency, userId } = auth;
    try {
      const clients = await listClients(db, userId);
      if (agency.role === "staff") return NextResponse.json({ agency, clients, plan: null, packages: null, packageOf: null });
      const [plan, packages, given] = await Promise.all([
        db.rpc("agency_plan", { p_agency: agency.id }),
        agency.panel.packages ? [] : agencyPackages(db, agency.id),
        db.from("accounts").select("id, package_id").eq("agency_id", agency.id).not("package_id", "is", null),
      ]);
      if (plan.error || given.error) throw plan.error ?? given.error;
      return NextResponse.json({
        agency,
        clients,
        plan: plan.data,
        packages: packages.map(({ id, name }) => ({ id, name })),
        packageOf: Object.fromEntries(given.data.map((a) => [a.id, a.package_id])),
      });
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
    const { db, agency, userId } = auth;
    const { packageId, copyFrom } = ((await request.clone().json().catch(() => null)) ?? {}) as { packageId?: unknown; copyFrom?: unknown };

    const [plan, packages, source] = await Promise.all([
      db.rpc("agency_plan", { p_agency: agency.id }),
      packageId ? agencyPackages(db, agency.id) : [],
      copyFrom ? db.rpc("agency_access", { p_user: userId, p_account: copyFrom }) : { data: null, error: null },
    ]);
    if (plan.error || source.error) throw plan.error ?? source.error;
    if (!plan.data?.mayAdd) {
      return NextResponse.json({ error: t(plan.data?.overdue ? "admin.planOverdue" : "admin.planFull") }, { status: 409 });
    }
    const pkg = packages.find((p) => p.id === packageId);
    if (packageId && !pkg) return NextResponse.json({ error: t("admin.packageNotFound") }, { status: 404 });
    if (copyFrom && !source.data) return NextResponse.json({ error: t("admin.clientNotFound") }, { status: 404 });

    const made = await createLogin(db, request, async (accountId) => {
      const { data, error } = await db.rpc("add_client", { p_agency: agency.id, p_account: accountId });
      return !error && data === true;
    });
    if (made instanceof Response) return made;

    // The login exists now and its password is shown once, so a failure here is told, not undone.
    let setupFailed = false;
    try {
      if (copyFrom) {
        const { error } = await db.rpc("copy_setup", { p_from: copyFrom, p_to: made.accountId });
        if (error) throw error;
      }
      if (pkg) await applyPackage(db, userId, made.accountId, pkg);
    } catch (err) {
      console.error("[POST /api/admin/clients] set-up error:", err);
      setupFailed = true;
    }
    const loginUrl = `${await crmUrl(request, db, made.accountId)}/login`;
    return NextResponse.json({ ...made, loginUrl, setupFailed }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
