// POST /api/admin/clients/:accountId/block { blocked: boolean }
// (platform admin only) → 200 { blocked }
//
// Block: set accounts.disabled_at (RLS shuts live sessions at once) and
// ban every member in Supabase Auth (no new logins or token refresh).
// Unblock reverses both.

import { NextResponse } from "next/server";

import {
  accountMemberIds,
  authorizeClientAction,
  loadActionableOwner,
} from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

/** ~100 years: Supabase Auth has no "forever". */
const BAN_FOREVER = "876000h";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  try {
    const auth = await authorizeClientAction(params);
    if (auth instanceof Response) return auth;
    const { db, accountId } = auth;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: t("common.invalidJson") }, { status: 400 });
    }
    const blocked = (body as { blocked?: unknown } | null)?.blocked;
    if (typeof blocked !== "boolean") {
      return NextResponse.json({ error: t("admin.blockedInvalid") }, { status: 400 });
    }

    const owner = await loadActionableOwner(db, accountId);
    if (owner instanceof Response) return owner;

    const { error: updateError } = await db
      .from("accounts")
      .update({ disabled_at: blocked ? new Date().toISOString() : null })
      .eq("id", accountId);
    if (updateError) {
      console.error("[POST /api/admin/clients/:id/block] account update error:", updateError);
      return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
    }

    const banDuration = blocked ? BAN_FOREVER : "none";
    const members = await accountMemberIds(db, accountId);
    const results = await Promise.all(
      members.map((id) => db.auth.admin.updateUserById(id, { ban_duration: banDuration })),
    );
    const failed = results.filter((r) => r.error);
    if (failed.length > 0) {
      console.error(
        `[POST /api/admin/clients/:id/block] ${failed.length}/${members.length} ban updates failed:`,
        failed.map((r) => r.error?.message),
      );
      return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
    }

    return NextResponse.json({ blocked });
  } catch (err) {
    return toErrorResponse(err);
  }
}
