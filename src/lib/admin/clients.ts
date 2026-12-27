// Guards and data access shared by the /api/admin/clients routes. Every
// function uses the service-role client from requirePlatformAdmin():
// these reads cross accounts on purpose.

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { summarizeClient, type ClientSummary } from "@/lib/admin/client-health";
import { requirePlatformAdmin } from "@/lib/admin/platform-admin";
import { isUuid } from "@/lib/api/v1/pagination";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const t = getT("Api.admin");

export type AdminClientRow = {
  accountId: string;
  name: string;
  ownerUserId: string;
  ownerEmail: string;
  isYou: boolean;
  isPlatformAdmin: boolean;
  teamSize: number;
  lastLoginAt: string | null;
  lastInboundAt: string | null;
  whatsappConnected: boolean;
  ownMetaApp: boolean;
  aiActive: boolean;
  aiAutoReply: boolean;
  aiRepliesThisMonth: number;
  capiEnabled: boolean;
} & ClientSummary;

export interface ClientOwner {
  userId: string;
  email: string;
  mustChangePassword: boolean;
  disabledAt: string | null;
  isPlatformAdmin: boolean;
}

interface AccountRow {
  id: string;
  name: string;
  owner_user_id: string;
  disabled_at: string | null;
}

interface ProfileRow {
  user_id: string;
  email: string | null;
  account_id: string;
}

/** Throw on a PostgREST error so the route answers 500. */
function check<T>(res: { data: T; error: unknown }, what: string): T {
  if (res.error) {
    throw new Error(`[admin/clients] ${what}: ${JSON.stringify(res.error)}`);
  }
  return res.data;
}

/** First instant of the current UTC month, ISO. */
function startOfUtcMonth(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

/**
 * Platform admin + rate limit for any /api/admin/clients route. Throws
 * Unauthorized/Forbidden (map with toErrorResponse); returns a 429
 * response when over budget.
 */
export async function authorizeAdmin(): Promise<
  NextResponse | { userId: string; db: SupabaseClient }
> {
  const { userId, db } = await requirePlatformAdmin();
  const limit = await checkRateLimit(`admin:${userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);
  return { userId, db };
}

/**
 * Guard for the per-client actions (password, block, open): admin, rate
 * limit, a UUID accountId, and not the caller's own account or one owned
 * by a platform admin. Refusals make no auth.admin call.
 */
export async function authorizeClientAction(
  params: Promise<{ accountId: string }>,
): Promise<NextResponse | { userId: string; db: SupabaseClient; accountId: string }> {
  const auth = await authorizeAdmin();
  if (auth instanceof Response) return auth;
  const { accountId } = await params;
  if (!isUuid(accountId)) {
    return NextResponse.json({ error: t("invalidAccountId") }, { status: 400 });
  }
  if (await isProtectedAccount(auth.db, auth.userId, accountId)) {
    return NextResponse.json({ error: t("protectedAccount") }, { status: 400 });
  }
  return { ...auth, accountId };
}

/** loadClientOwner, answering 404 / 400 when there is nothing to act on. */
export async function loadActionableOwner(
  db: SupabaseClient,
  accountId: string,
): Promise<NextResponse | ClientOwner> {
  const owner = await loadClientOwner(db, accountId);
  if (!owner) return NextResponse.json({ error: t("clientNotFound") }, { status: 404 });
  // Belt and braces: authorizeClientAction already refused these.
  if (owner.isPlatformAdmin) {
    return NextResponse.json({ error: t("protectedAccount") }, { status: 400 });
  }
  return owner;
}

/** The account the caller works in (their profile's account_id). */
export async function callerAccountId(
  db: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const data = check(
    await db.from("profiles").select("account_id").eq("user_id", userId).maybeSingle(),
    "caller profile",
  ) as { account_id: string } | null;
  return data?.account_id ?? null;
}

/**
 * True when a platform admin must not act on `accountId`: it is the
 * caller's own account, or its owner is a platform admin. Database only,
 * so a refused request makes no auth.admin call.
 */
export async function isProtectedAccount(
  db: SupabaseClient,
  callerUserId: string,
  accountId: string,
): Promise<boolean> {
  if ((await callerAccountId(db, callerUserId)) === accountId) return true;
  const account = check(
    await db.from("accounts").select("owner_user_id").eq("id", accountId).maybeSingle(),
    "account owner",
  ) as { owner_user_id: string } | null;
  if (!account) return false;
  if (account.owner_user_id === callerUserId) return true;
  return ownerIsPlatformAdmin(db, account.owner_user_id);
}

/**
 * Like isPlatformAdmin() but throws on a lookup error instead of
 * answering false: here "false" would let an action through.
 */
async function ownerIsPlatformAdmin(db: SupabaseClient, userId: string): Promise<boolean> {
  const row = check(
    await db.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
    "platform_admins",
  );
  return !!row;
}

/** The account's owner as Supabase Auth sees them, or null if either is missing. */
export async function loadClientOwner(
  db: SupabaseClient,
  accountId: string,
): Promise<ClientOwner | null> {
  const account = check(
    await db
      .from("accounts")
      .select("owner_user_id, disabled_at")
      .eq("id", accountId)
      .maybeSingle(),
    "account",
  ) as { owner_user_id: string; disabled_at: string | null } | null;
  if (!account) return null;

  const { data, error } = await db.auth.admin.getUserById(account.owner_user_id);
  if (error || !data.user) {
    if (error) console.error("[loadClientOwner] getUserById error:", error.message);
    return null;
  }

  return {
    userId: data.user.id,
    email: data.user.email ?? "",
    mustChangePassword: data.user.app_metadata?.must_change_password === true,
    disabledAt: account.disabled_at,
    isPlatformAdmin: await ownerIsPlatformAdmin(db, data.user.id),
  };
}

/** Everyone in the account (owner included), and who their own team has blocked. */
export async function accountMemberIds(
  db: SupabaseClient,
  accountId: string,
): Promise<{ userId: string; blocked: boolean }[]> {
  const rows = check(
    await db.from("profiles").select("user_id, blocked_at").eq("account_id", accountId),
    "account members",
  ) as { user_id: string; blocked_at: string | null }[];
  return rows.map((r) => ({ userId: r.user_id, blocked: !!r.blocked_at }));
}

/** The given user ids minus platform admins: blocking never bans an admin. */
export async function withoutPlatformAdmins(
  db: SupabaseClient,
  userIds: string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = check(
    await db.from("platform_admins").select("user_id").in("user_id", userIds),
    "platform_admins",
  ) as { user_id: string }[];
  const admins = new Set(rows.map((r) => r.user_id));
  return userIds.filter((id) => !admins.has(id));
}

/**
 * Every account for the Admin page, minus leftovers: an account is left
 * out when its owner has no profile, or the owner's profile belongs to
 * another account (they moved there through an invite).
 *
 * shortcut: a few queries per account; fine for the handful of clients
 * one owner manages. Batch them if the list ever grows to hundreds.
 */
export async function listClients(
  db: SupabaseClient,
  callerUserId: string,
): Promise<AdminClientRow[]> {
  const [accountsRes, profilesRes, adminsRes, waRes, aiRes, capiRes] = await Promise.all([
    db
      .from("accounts")
      .select("id, name, owner_user_id, disabled_at, created_at")
      .order("created_at", { ascending: true }),
    db.from("profiles").select("user_id, email, account_id"),
    db.from("platform_admins").select("user_id"),
    db
      .from("whatsapp_config")
      .select("account_id, status, meta_app_id, last_registration_error"),
    db.from("ai_configs").select("account_id, is_active, auto_reply_enabled"),
    db.from("meta_capi_config").select("account_id, is_enabled"),
  ]);

  const accounts = check(accountsRes, "accounts") as AccountRow[];
  const profiles = check(profilesRes, "profiles") as ProfileRow[];
  const admins = new Set(
    (check(adminsRes, "platform_admins") as { user_id: string }[]).map((r) => r.user_id),
  );
  const wa = new Map(
    (
      check(waRes, "whatsapp_config") as {
        account_id: string;
        status: string | null;
        meta_app_id: string | null;
        last_registration_error: string | null;
      }[]
    ).map((r) => [r.account_id, r]),
  );
  const ai = new Map(
    (
      check(aiRes, "ai_configs") as {
        account_id: string;
        is_active: boolean;
        auto_reply_enabled: boolean;
      }[]
    ).map((r) => [r.account_id, r]),
  );
  const capi = new Map(
    (check(capiRes, "meta_capi_config") as { account_id: string; is_enabled: boolean }[]).map(
      (r) => [r.account_id, r],
    ),
  );

  const profileByUser = new Map(profiles.map((p) => [p.user_id, p]));
  const teamSize = new Map<string, number>();
  for (const p of profiles) teamSize.set(p.account_id, (teamSize.get(p.account_id) ?? 0) + 1);
  const callerAccount = profileByUser.get(callerUserId)?.account_id ?? null;
  const monthStart = startOfUtcMonth();

  const listed = accounts.filter(
    (a) => profileByUser.get(a.owner_user_id)?.account_id === a.id,
  );

  return Promise.all(
    listed.map(async (a): Promise<AdminClientRow> => {
      const [userRes, inboundRes, usageRes, capiFailRes] = await Promise.all([
        db.auth.admin.getUserById(a.owner_user_id),
        db
          .from("conversations")
          .select("last_inbound_at")
          .eq("account_id", a.id)
          .not("last_inbound_at", "is", null)
          .order("last_inbound_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        db
          .from("ai_usage_log")
          .select("id", { count: "exact", head: true })
          .eq("account_id", a.id)
          .eq("mode", "auto_reply")
          .gte("created_at", monthStart),
        db
          .from("capi_events_log")
          .select("error_message")
          .eq("account_id", a.id)
          .eq("status", "failed")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (userRes.error) {
        console.error("[listClients] getUserById error:", userRes.error.message);
      }
      const user = userRes.data?.user ?? null;
      const inbound = check(inboundRes, "last inbound") as { last_inbound_at: string } | null;
      check(usageRes, "ai usage");
      const capiFail = check(capiFailRes, "capi failure") as {
        error_message: string | null;
      } | null;

      const waRow = wa.get(a.id);
      const aiRow = ai.get(a.id);
      const health = {
        disabledAt: a.disabled_at,
        mustChangePassword: user?.app_metadata?.must_change_password === true,
        whatsappStatus: waRow?.status ?? null,
        metaAppId: waRow?.meta_app_id ?? null,
        aiActive: aiRow?.is_active === true,
        aiAutoReply: aiRow?.auto_reply_enabled === true,
        aiRepliesThisMonth: usageRes.count ?? 0,
        capiEnabled: capi.get(a.id)?.is_enabled === true,
        lastCapiFailure: capiFail?.error_message ?? null,
        lastRegistrationError: waRow?.last_registration_error ?? null,
        lastInboundAt: inbound?.last_inbound_at ?? null,
      };

      return {
        accountId: a.id,
        name: a.name,
        ownerUserId: a.owner_user_id,
        ownerEmail: user?.email ?? profileByUser.get(a.owner_user_id)?.email ?? "",
        isYou: a.id === callerAccount,
        isPlatformAdmin: admins.has(a.owner_user_id),
        teamSize: teamSize.get(a.id) ?? 0,
        lastLoginAt: user?.last_sign_in_at ?? null,
        lastInboundAt: health.lastInboundAt,
        whatsappConnected: health.whatsappStatus === "connected",
        ownMetaApp: !!health.metaAppId,
        aiActive: health.aiActive,
        aiAutoReply: health.aiAutoReply,
        aiRepliesThisMonth: health.aiRepliesThisMonth,
        capiEnabled: health.capiEnabled,
        ...summarizeClient(health),
      };
    }),
  );
}
