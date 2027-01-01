// PATCH /api/account/owner (form: accountId, name, photo?, removePhoto?) → 200 { owner }
//
// Settings > Profile while an agency has this client open: it changes the
// client's owner, whose row only they themselves may write, hence the
// service role. 403 outside a visit. Login email and password are not here.

import { NextResponse } from "next/server";

import { ForbiddenError, requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import { mediaProxyUrl } from "@/lib/storage/media-ref";

const t = getT("Api");

const MAX_NAME = 120;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const limit = await checkRateLimit(`account:owner:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const form = await request.formData().catch(() => null);
    // The page may still show a client that was left in another tab.
    if (!ctx.visiting || form?.get("accountId") !== ctx.accountId) throw new ForbiddenError();

    const name = form.get("name");
    const photo = form.get("photo");
    const fullName = typeof name === "string" ? name.trim() : "";
    if (
      !fullName || fullName.length > MAX_NAME ||
      (photo !== null && (typeof photo === "string" || !EXTENSION[photo.type] || photo.size > MAX_PHOTO_BYTES))
    ) {
      return NextResponse.json({ error: t("common.invalidRequestBody") }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: account, error: accountError } = await db
      .from("accounts").select("owner_user_id").eq("id", ctx.accountId).single();
    if (accountError) throw accountError;

    const change: { full_name: string; avatar_url?: string | null } = { full_name: fullName };
    if (photo) {
      const path = `${account.owner_user_id}/avatar-${Date.now()}.${EXTENSION[photo.type]}`;
      const { error } = await db.storage.from("avatars").upload(path, photo, { contentType: photo.type });
      if (error) throw error;
      change.avatar_url = mediaProxyUrl("avatars", path);
    } else if (form.get("removePhoto")) {
      change.avatar_url = null;
    }

    const { data: owner, error } = await db
      .from("profiles")
      .update(change)
      .eq("user_id", account.owner_user_id)
      .eq("account_id", ctx.accountId)
      .select("user_id, full_name, email, avatar_url, created_at")
      .single();
    if (error) throw error;
    return NextResponse.json({ owner });
  } catch (err) {
    return toErrorResponse(err);
  }
}
