// What one client has and sees (agency owner or admin, or the platform).
// GET → { features, hidden, labels, use, limits }; features: what the agency
//   chose; limits: what it may not give at all; use: what is running now.
// PUT { features, hidden, labels } → 200; both lists are complete.

import { NextResponse } from "next/server";

import { authorizeClientAction } from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { readSetup } from "@/lib/features/setup";
import { getT } from "@/lib/i18n/translate";

type Params = { params: Promise<{ accountId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const auth = await authorizeClientAction(params, false);
    if (auth instanceof Response) return auth;
    const { db, accountId } = auth;
    const [features, hidden, account, use] = await Promise.all([
      db.rpc("account_wish", { p_account: accountId }),
      db.from("hidden_parts").select("parts").eq("account_id", accountId).eq("scope", "agency").maybeSingle(),
      db.from("accounts").select("labels, agency:agencies(limits)").eq("id", accountId).single(),
      db.rpc("feature_use", { p_account: accountId }),
    ]);
    for (const { error } of [features, hidden, account, use]) if (error) throw error;
    return NextResponse.json({
      features: features.data,
      hidden: hidden.data?.parts ?? [],
      labels: account.data!.labels,
      use: use.data,
      limits: (account.data as unknown as { agency: { limits: Record<string, string> } | null }).agency?.limits ?? {},
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    const auth = await authorizeClientAction(params, false);
    if (auth instanceof Response) return auth;
    const { db, accountId, userId } = auth;
    const setup = readSetup(await request.json().catch(() => null));
    if (!setup) return NextResponse.json({ error: getT("Api.common")("invalidJson") }, { status: 400 });
    const { error } = await db.rpc("set_account_features", {
      p_actor: userId, p_account: accountId, p_features: setup.features, p_hidden: setup.hidden,
    });
    if (error) throw error;
    const { error: named } = await db.from("accounts").update({ labels: setup.labels }).eq("id", accountId);
    if (named) throw named;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
