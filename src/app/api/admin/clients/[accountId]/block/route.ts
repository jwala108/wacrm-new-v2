// POST /api/admin/clients/:accountId/block { blocked: boolean }
// (agency owner or admin) → 200 { blocked }
//
// Block: set accounts.disabled_at (RLS shuts live sessions at once) and
// ban every member in Supabase Auth (no new logins or token refresh),
// except people of an agency or the platform. Unblock reverses both, bans first.

import { NextResponse } from "next/server";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  accountMemberIds,
  authorizeClientAction,
  loadActionableOwner,
  withoutProtected,
} from "@/lib/admin/clients";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

/** ~100 years: Supabase Auth has no "forever". */
const BAN_FOREVER = "876000h";

async function setDisabledAt(
  db: SupabaseClient,
  accountId: string,
  value: string | null,
): Promise<boolean> {
  const { error } = await db.from("accounts").update({ disabled_at: value }).eq("id", accountId);
  if (error) {
    console.error("[POST /api/admin/clients/:id/block] account update error:", error);
    return false;
  }
  return true;
}

async function setBans(db: SupabaseClient, userIds: string[], banDuration: string): Promise<boolean> {
  const results = await Promise.all(
    userIds.map((id) => db.auth.admin.updateUserById(id, { ban_duration: banDuration })),
  );
  const failed = results.filter((r) => r.error);
  if (failed.length > 0) {
    console.error(
      `[POST /api/admin/clients/:id/block] ${failed.length}/${userIds.length} ban updates failed:`,
      failed.map((r) => r.error?.message),
    );
    return false;
  }
  return true;
}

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

    // Block: disabled_at first (RLS shuts live sessions at once), then
    // bans. Unblock: lift the bans first, so a failed lift never shows
    // the account as active.
    if (blocked) {
      if (!(await setDisabledAt(db, accountId, new Date().toISOString()))) {
        return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
      }
      // Never ban someone of an agency or the platform who sits on this team.
      const all = await accountMemberIds(db, accountId);
      const members = await withoutProtected(db, all.map((m) => m.userId));
      if (!(await setBans(db, members, BAN_FOREVER))) {
        return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
      }
    } else {
      // Lifting a ban is always safe, so no filter here.
      // Who their own team blocked stays banned.
      const all = await accountMemberIds(db, accountId);
      const members = all.filter((m) => !m.blocked).map((m) => m.userId);
      if (!(await setBans(db, members, "none"))) {
        return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
      }
      if (!(await setDisabledAt(db, accountId, null))) {
        return NextResponse.json({ error: t("admin.blockFailed") }, { status: 500 });
      }
    }

    return NextResponse.json({ blocked });
  } catch (err) {
    return toErrorResponse(err);
  }
}
