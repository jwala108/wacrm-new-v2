// POST   /api/account/members/[userId]/block { keep, to, keysOff } — block
// DELETE /api/account/members/[userId]/block                       — unblock
//
// The database shuts a blocked member out at once (is_account_member(),
// migration 093); the ban in Supabase Auth also stops new sign-ins.

import { NextResponse } from "next/server";

import { authorizeMemberLogin, BAN_FOREVER } from "@/lib/account/managed-member";
import { memberRpcError } from "@/lib/account/member-errors";
import { isUuid } from "@/lib/api/v1/pagination";
import { toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

interface Params {
  params: Promise<{ userId: string }>;
}

export async function POST(request: Request, { params }: Params) {
  try {
    const auth = await authorizeMemberLogin(params);
    if (auth instanceof Response) return auth;

    const body = (await request.json().catch(() => null)) as {
      keep?: unknown;
      to?: unknown;
      keysOff?: unknown;
    } | null;
    const to = body?.to ?? null;
    if (
      typeof body?.keep !== "boolean" ||
      typeof body.keysOff !== "boolean" ||
      (to !== null && !(typeof to === "string" && isUuid(to)))
    ) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }
    const { error } = await auth.ctx.supabase.rpc("block_member", {
      p_user_id: auth.userId,
      p_keep: body.keep,
      p_to: to,
      p_keys_off: body.keysOff,
    });
    if (error) return memberRpcError(error);

    const ban = await auth.db.auth.admin.updateUserById(auth.userId, { ban_duration: BAN_FOREVER });
    // They already see and change nothing, so this is not a failed block.
    if (ban.error) console.error("[block member] ban error:", ban.error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const auth = await authorizeMemberLogin(params);
    if (auth instanceof Response) return auth;

    // The ban first: a member shown as unblocked must be able to sign in.
    const lift = await auth.db.auth.admin.updateUserById(auth.userId, { ban_duration: "none" });
    if (lift.error) {
      console.error("[unblock member] lift error:", lift.error.message);
      return NextResponse.json({ error: t("account.members.updateFailed") }, { status: 500 });
    }
    const { error } = await auth.ctx.supabase.rpc("unblock_member", { p_user_id: auth.userId });
    if (error) return memberRpcError(error);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
