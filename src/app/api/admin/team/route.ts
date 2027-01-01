// The people of the agency (its owner and admins).
// GET → { members, people, clients }; people: the rest of the agency's own CRM team.
// PUT { userId, role: 'admin' | 'staff' | null, accounts } → 200; null takes the person out.

import { NextResponse } from "next/server";

import { authorizeAgency, callerAccountId, listClients } from "@/lib/admin/clients";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

export async function GET() {
  try {
    const auth = await authorizeAgency(true, true, "team");
    if (auth instanceof Response) return auth;
    const { db, userId, agency } = auth;
    const [members, home, clients] = await Promise.all([
      db.from("agency_members").select("user_id, role, agency_member_accounts(account_id)").eq("agency_id", agency.id).order("created_at"),
      callerAccountId(db, userId),
      listClients(db, userId),
    ]);
    if (members.error) throw members.error;
    const ids = members.data.map((m) => m.user_id as string);
    const [names, team] = await Promise.all([
      db.from("profiles").select("user_id, full_name, email").in("user_id", ids),
      db.from("profiles").select("user_id, full_name, email").eq("account_id", home).is("blocked_at", null).order("full_name"),
    ]);
    if (names.error || team.error) throw names.error ?? team.error;
    const person = (p: { user_id: string; full_name: string | null; email: string | null } | undefined) => ({
      name: p?.full_name || p?.email || "",
      email: p?.email ?? "",
    });
    return NextResponse.json({
      members: members.data.map((m) => ({
        userId: m.user_id,
        role: m.role,
        accounts: (m.agency_member_accounts as { account_id: string }[]).map((a) => a.account_id),
        ...person(names.data.find((p) => p.user_id === m.user_id)),
      })),
      people: team.data.filter((p) => !ids.includes(p.user_id)).map((p) => ({ userId: p.user_id, ...person(p) })),
      clients: clients.filter((c) => !c.isYou).map((c) => ({ accountId: c.accountId, name: c.name })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizeAgency(true, false, "team");
    if (auth instanceof Response) return auth;
    const t = getT("Api");
    const body = (await request.json().catch(() => null)) as { userId?: unknown; role?: unknown; accounts?: unknown } | null;
    const accounts = Array.isArray(body?.accounts) ? body.accounts : [];
    if (!isUuid(body?.userId) || ![null, "admin", "staff"].includes(body?.role as string | null) || !accounts.every(isUuid)) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    const { error } = await auth.db.rpc("set_agency_member", {
      p_actor: auth.userId, p_user: body!.userId, p_role: body!.role, p_accounts: accounts,
    });
    if (error?.code === "42501") return NextResponse.json({ error: t("admin.memberRefused") }, { status: 403 });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
