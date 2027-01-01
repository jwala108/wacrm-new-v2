// Guards and data access shared by the /api/admin/clients routes. Every
// function uses the service-role client from requirePlatformAdmin():
// these reads cross accounts on purpose.

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { clientProblems, type Problem, type RawHealth } from "@/lib/admin/client-health";
import { agencyOf, isPlatformAdmin, requireAgency, requirePlatformAdmin, requireUser, type Agency } from "@/lib/admin/platform-admin";
import type { PanelPart } from "@/lib/admin/panel";
import { logTeam } from "@/lib/account/log-team";
import { isUuid } from "@/lib/api/v1/pagination";
import { ForbiddenError } from "@/lib/auth/account";
import type { FeatureState } from "@/lib/features/registry";
import { getT } from "@/lib/i18n/translate";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const t = getT("Api.admin");

export type AdminClientRow = {
  accountId: string;
  /** As the client itself has it: their own brand, else the account's name. */
  name: string;
  ownerEmail: string;
  /** Whom to call, not the WhatsApp number. */
  phone: string | null;
  isYou: boolean;
  /** Its owner runs an agency or the platform. */
  isProtected: boolean;
  blocked: boolean;
  teamSize: number;
  leads: number;
  /** In the last 30 days. */
  newLeads: number;
  /** Chats with an unread message. */
  waiting: number;
  lastLoginAt: string | null;
  lastInboundAt: string | null;
  package: string | null;
  features: Partial<Record<string, FeatureState>>;
  health: RawHealth;
  problems: Problem[];
};

/** What agency_plan() answers (migration 183). */
export interface AgencyPlan {
  plan: string | null;
  planId: string | null;
  /** Null: as many clients as they like. */
  limit: number | null;
  clients: number;
  /** Null: nothing to pay. */
  paidUntil: string | null;
  /** Razorpay's word, or 'ending' after they stopped it. */
  status: string | null;
  /** More than a week late. */
  overdue: boolean;
  mayAdd: boolean;
}

/** Throw on a PostgREST error so the route answers 500. */
function check<T>(res: { data: T; error: unknown }, what: string): T {
  if (res.error) {
    throw new Error(`[admin/clients] ${what}: ${JSON.stringify(res.error)}`);
  }
  return res.data;
}

const adminLimit = (userId: string, read: boolean) =>
  read ? checkRateLimit(`admin-read:${userId}`, RATE_LIMITS.adminRead) : checkRateLimit(`admin:${userId}`, RATE_LIMITS.adminAction);

/**
 * Agency owner or admin + rate limit for the /api/admin/clients routes.
 * Throws Unauthorized/Forbidden (map with toErrorResponse); returns a 429
 * response when over budget.
 */
export async function authorizeAgency(
  manage = true,
  read = false,
  /** Refused when the platform took this part of the panel away. */
  part?: PanelPart,
): Promise<NextResponse | { userId: string; db: SupabaseClient; agency: Agency }> {
  const auth = await requireAgency(manage, part);
  const limit = await adminLimit(auth.userId, read);
  return limit.success ? auth : rateLimitResponse(limit);
}

/** Platform admin + the same rate limit, for the agencies. */
export async function authorizePlatform(read = false): Promise<NextResponse | { userId: string; db: SupabaseClient }> {
  const auth = await requirePlatformAdmin();
  const limit = await adminLimit(auth.userId, read);
  return limit.success ? auth : rateLimitResponse(limit);
}

/**
 * Guard for the per-client actions: agency owner or admin, rate limit, a
 * UUID accountId, and a client of this agency. The platform's owner may act on
 * every account. With `login` (password, email, block) also not the caller's
 * own account, or one whose owner is not below the caller. Refusals make no
 * auth.admin call.
 */
export async function authorizeClientAction(
  params: Promise<{ accountId: string }>,
  login = true,
): Promise<NextResponse | { userId: string; db: SupabaseClient; accountId: string }> {
  const { userId, db } = await requireUser();
  const [agency, platform] = await Promise.all([agencyOf(db, userId), isPlatformAdmin(db, userId)]);
  if (!platform && (!agency || agency.role === "staff")) throw new ForbiddenError();
  const limit = await adminLimit(userId, false);
  if (!limit.success) return rateLimitResponse(limit);
  const { accountId } = await params;
  if (!isUuid(accountId)) {
    return NextResponse.json({ error: t("invalidAccountId") }, { status: 400 });
  }
  if (!platform) {
    const access = check(await db.rpc("agency_access", { p_user: userId, p_account: accountId }), "agency access");
    if (!access) return NextResponse.json({ error: t("clientNotFound") }, { status: 404 });
  }
  if (login && (await isProtectedAccount(db, userId, accountId, platform))) {
    return NextResponse.json({ error: t("protectedAccount") }, { status: 400 });
  }
  return { userId, db, accountId };
}

/** The user id of the account's owner, or a 404. */
export async function loadActionableOwner(db: SupabaseClient, accountId: string): Promise<NextResponse | string> {
  const account = check(
    await db.from("accounts").select("owner_user_id").eq("id", accountId).maybeSingle(),
    "account",
  ) as { owner_user_id: string } | null;
  return account?.owner_user_id ?? NextResponse.json({ error: t("clientNotFound") }, { status: 404 });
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
 * True when nobody may change the login of `accountId`: it is the caller's
 * own account, or its owner runs the platform, or an agency and the caller is
 * not the platform. Database only, so a refused request makes no auth.admin call.
 */
export async function isProtectedAccount(
  db: SupabaseClient,
  callerUserId: string,
  accountId: string,
  platform = false,
): Promise<boolean> {
  if ((await callerAccountId(db, callerUserId)) === accountId) return true;
  const account = check(
    await db.from("accounts").select("owner_user_id").eq("id", accountId).maybeSingle(),
    "account owner",
  ) as { owner_user_id: string } | null;
  if (!account) return false;
  if (account.owner_user_id === callerUserId) return true;
  return (await protectedAmong(db, [account.owner_user_id], platform)).size > 0;
}

/** Of these people, who runs the platform or (unless the platform asks) an agency. Throws on a lookup error. */
async function protectedAmong(db: SupabaseClient, userIds: string[], platform = false): Promise<Set<string>> {
  const found = await Promise.all(
    (platform ? ["platform_admins"] : ["platform_admins", "agency_members"]).map(async (table) =>
      check(await db.from(table).select("user_id").in("user_id", userIds), table) as { user_id: string }[]),
  );
  return new Set(found.flat().map((r) => r.user_id));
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

/** The given user ids without the people of the platform and, unless it is the platform that blocks, of an agency. */
export async function withoutProtected(db: SupabaseClient, userIds: string[], platform = false): Promise<string[]> {
  if (userIds.length === 0) return [];
  const kept = await protectedAmong(db, userIds, platform);
  return userIds.filter((id) => !kept.has(id));
}

/** One row of agency_clients() (migration 204). */
interface ClientRow {
  account_id: string;
  name: string;
  owner_user_id: string;
  owner_email: string | null;
  disabled_at: string | null;
  last_login_at: string | null;
  protected: boolean;
  team_size: number;
  leads: number;
  leads_30: number;
  waiting: number;
  last_inbound_at: string | null;
  contact_phone: string | null;
  package: string | null;
  features: Partial<Record<string, FeatureState>>;
  health: RawHealth;
}

/**
 * Every client the caller may open, with its health, in one query. For the
 * platform's owner also those of one agency, or every agency's own account.
 */
export async function listClients(
  db: SupabaseClient,
  callerUserId: string,
  of: { agency?: string; homes?: true } = {},
): Promise<(AdminClientRow & { ownerUserId: string })[]> {
  const [rows, home] = await Promise.all([
    db.rpc("agency_clients", { p_user: callerUserId, p_agency: of.agency ?? null, p_homes: of.homes ?? false }),
    callerAccountId(db, callerUserId),
  ]);
  return (check(rows, "agency_clients") as ClientRow[]).map((r) => ({
    accountId: r.account_id,
    name: r.name,
    ownerUserId: r.owner_user_id,
    ownerEmail: r.owner_email ?? "",
    phone: r.contact_phone,
    isYou: r.account_id === home,
    isProtected: r.protected,
    blocked: r.disabled_at !== null,
    teamSize: r.team_size,
    leads: r.leads,
    newLeads: r.leads_30,
    waiting: r.waiting,
    lastLoginAt: r.last_login_at,
    lastInboundAt: r.last_inbound_at,
    package: r.package,
    features: r.features,
    health: r.health,
    problems: clientProblems({ blockedSince: r.disabled_at, lastLoginAt: r.last_login_at, features: r.features, health: r.health }),
  }));
}

/** ~100 years: Supabase Auth has no "forever". */
const BAN_FOREVER = "876000h";

async function setBans(db: SupabaseClient, userIds: string[], ban_duration: string): Promise<void> {
  const results = await Promise.all(userIds.map((id) => db.auth.admin.updateUserById(id, { ban_duration })));
  const failed = results.flatMap((r) => (r.error ? [r.error.message] : []));
  if (failed.length) throw new Error(`[setAccountBlocked] ${failed.length}/${userIds.length} ban updates failed: ${failed.join("; ")}`);
}

/**
 * Shuts a whole account out, or lets it back in, and writes it in its history.
 * Throws when a part failed. `platform`: the people of an agency too.
 */
export async function setAccountBlocked(
  db: SupabaseClient, actor: string, accountId: string, blocked: boolean, platform = false,
): Promise<void> {
  const disable = async (at: string | null) =>
    check(await db.from("accounts").update({ disabled_at: at }).eq("id", accountId), "account update");
  const all = await accountMemberIds(db, accountId);
  // Block: disabled_at first (RLS shuts live sessions at once), then bans.
  // Unblock: lift the bans first, so a failed lift never shows the account as active.
  if (blocked) {
    await disable(new Date().toISOString());
    await setBans(db, await withoutProtected(db, all.map((m) => m.userId), platform), BAN_FOREVER);
  } else {
    // Who their own team blocked stays banned.
    await setBans(db, all.filter((m) => !m.blocked).map((m) => m.userId), "none");
    await disable(null);
  }
  await logTeam(accountId, actor, "Access", blocked ? "account_blocked" : "account_unblocked");
}
