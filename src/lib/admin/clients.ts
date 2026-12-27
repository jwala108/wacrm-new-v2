// Guards and data access shared by the /api/admin/clients routes. Every
// function uses the service-role client from requirePlatformAdmin():
// these reads cross accounts on purpose.

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { summarizeClient, type ClientSummary } from "@/lib/admin/client-health";
import { requireAgency, requirePlatformAdmin, type Agency } from "@/lib/admin/platform-admin";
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
  /** Its owner runs an agency or the platform. */
  isProtected: boolean;
  teamSize: number;
  leads: number;
  /** In the last 30 days. */
  newLeads: number;
  /** Chats with an unread message. */
  waiting: number;
  whatsappAlert: string | null;
  lastLoginAt: string | null;
  lastInboundAt: string | null;
  whatsappConnected: boolean;
  ownMetaApp: boolean;
  aiActive: boolean;
  aiAutoReply: boolean;
  aiRepliesThisMonth: number;
  capiEnabled: boolean;
} & ClientSummary;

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

export interface ClientOwner {
  userId: string;
  email: string;
  mustChangePassword: boolean;
  disabledAt: string | null;
  isProtected: boolean;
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
): Promise<NextResponse | { userId: string; db: SupabaseClient; agency: Agency }> {
  const auth = await requireAgency(manage);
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
 * UUID accountId, and a client of this agency. With `login` (password,
 * block) also not the caller's own account or one owned by a colleague or
 * a platform admin. Refusals make no auth.admin call.
 */
export async function authorizeClientAction(
  params: Promise<{ accountId: string }>,
  login = true,
): Promise<NextResponse | { userId: string; db: SupabaseClient; agency: Agency; accountId: string }> {
  const auth = await authorizeAgency();
  if (auth instanceof Response) return auth;
  const { accountId } = await params;
  if (!isUuid(accountId)) {
    return NextResponse.json({ error: t("invalidAccountId") }, { status: 400 });
  }
  const access = check(
    await auth.db.rpc("agency_access", { p_user: auth.userId, p_account: accountId }),
    "agency access",
  );
  if (!access) return NextResponse.json({ error: t("clientNotFound") }, { status: 404 });
  if (login && (await isProtectedAccount(auth.db, auth.userId, accountId))) {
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
  if (owner.isProtected) {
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
 * True when nobody may change the login of `accountId`: it is the caller's
 * own account, or its owner runs an agency or the platform. Database only,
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
  return (await protectedAmong(db, [account.owner_user_id])).size > 0;
}

/** Of these people, who runs an agency or the platform. Throws on a lookup error. */
async function protectedAmong(db: SupabaseClient, userIds: string[]): Promise<Set<string>> {
  const [platform, agency] = await Promise.all([
    db.from("platform_admins").select("user_id").in("user_id", userIds),
    db.from("agency_members").select("user_id").in("user_id", userIds),
  ]);
  return new Set(
    [
      ...(check(platform, "platform_admins") as { user_id: string }[]),
      ...(check(agency, "agency_members") as { user_id: string }[]),
    ].map((r) => r.user_id),
  );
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
    isProtected: (await protectedAmong(db, [data.user.id])).size > 0,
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

/** The given user ids without the people of an agency or the platform: blocking a client never bans them. */
export async function withoutProtected(db: SupabaseClient, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const kept = await protectedAmong(db, userIds);
  return userIds.filter((id) => !kept.has(id));
}

/** One row of agency_clients() (migration 181). */
interface ClientRow {
  account_id: string;
  name: string;
  agency_id: string | null;
  owner_user_id: string;
  owner_email: string | null;
  disabled_at: string | null;
  must_change_password: boolean;
  last_login_at: string | null;
  protected: boolean;
  team_size: number;
  leads: number;
  leads_30: number;
  waiting: number;
  last_inbound_at: string | null;
  whatsapp_status: string | null;
  meta_app_id: string | null;
  registration_error: string | null;
  whatsapp_alert: string | null;
  ai_active: boolean;
  ai_auto_reply: boolean;
  ai_replies: number;
  capi_enabled: boolean;
  capi_error: string | null;
}

/** Every client the caller may open, with its health, in one query. */
export async function listClients(db: SupabaseClient, callerUserId: string): Promise<AdminClientRow[]> {
  const [rows, home] = await Promise.all([
    db.rpc("agency_clients", { p_user: callerUserId }),
    callerAccountId(db, callerUserId),
  ]);
  return (check(rows, "agency_clients") as ClientRow[]).map((r) => ({
    accountId: r.account_id,
    name: r.name,
    ownerUserId: r.owner_user_id,
    ownerEmail: r.owner_email ?? "",
    isYou: r.account_id === home,
    isProtected: r.protected,
    teamSize: r.team_size,
    leads: r.leads,
    newLeads: r.leads_30,
    waiting: r.waiting,
    lastLoginAt: r.last_login_at,
    lastInboundAt: r.last_inbound_at,
    whatsappConnected: r.whatsapp_status === "connected",
    whatsappAlert: r.whatsapp_alert,
    ownMetaApp: !!r.meta_app_id,
    aiActive: r.ai_active,
    aiAutoReply: r.ai_auto_reply,
    aiRepliesThisMonth: r.ai_replies,
    capiEnabled: r.capi_enabled,
    ...summarizeClient({
      disabledAt: r.disabled_at,
      mustChangePassword: r.must_change_password,
      whatsappStatus: r.whatsapp_status,
      aiActive: r.ai_active,
      capiEnabled: r.capi_enabled,
      lastCapiFailure: r.capi_error,
      lastRegistrationError: r.registration_error,
    }),
  }));
}
