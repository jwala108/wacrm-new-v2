import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError } from "@/lib/auth/account";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { createFakeAdminDb, type FakeAdminDb } from "../fake-admin-db.test-utils";

const h = vi.hoisted(() => ({
  db: null as unknown as FakeAdminDb,
  deny: null as Error | null,
  rateOk: true,
}));

vi.mock("@/lib/admin/platform-admin", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/admin/platform-admin")>();
  return {
    ...orig,
    requirePlatformAdmin: vi.fn(async () => {
      if (h.deny) throw h.deny;
      return { userId: U_ADMIN, email: "owner@example.com", db: h.db.client };
    }),
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...orig,
    checkRateLimit: vi.fn(() =>
      h.rateOk
        ? { success: true, remaining: 29, reset: Date.now() + 60_000, limit: 30 }
        : { success: false, remaining: 0, reset: Date.now() + 60_000, limit: 30 },
    ),
  };
});

import { GET, POST } from "./route";

const U_ADMIN = "00000000-0000-4000-8000-00000000000a";
const A_ADMIN = "aaaaaaaa-0000-4000-8000-00000000000a";
const U_C1 = "00000000-0000-4000-8000-000000000001";
const A_C1 = "aaaaaaaa-0000-4000-8000-000000000001";
// Signed up, then joined C1 through an invite: their personal account is a leftover.
const U_LEFT = "00000000-0000-4000-8000-000000000002";
const A_LEFT = "aaaaaaaa-0000-4000-8000-000000000002";
// Account whose owner has no profile at all.
const U_GHOST = "00000000-0000-4000-8000-000000000003";
const A_GHOST = "aaaaaaaa-0000-4000-8000-000000000003";

const PASSWORD_RE =
  /^[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}$/;

function world() {
  return createFakeAdminDb({
    tables: {
      platform_admins: [{ user_id: U_ADMIN }],
      accounts: [
        { id: A_ADMIN, name: "Owner HQ", owner_user_id: U_ADMIN, disabled_at: null, created_at: "2026-01-01T00:00:00Z" },
        { id: A_C1, name: "Client One", owner_user_id: U_C1, disabled_at: null, created_at: "2026-02-01T00:00:00Z" },
        { id: A_LEFT, name: "Leftover", owner_user_id: U_LEFT, disabled_at: null, created_at: "2026-03-01T00:00:00Z" },
        { id: A_GHOST, name: "Ghost", owner_user_id: U_GHOST, disabled_at: null, created_at: "2026-04-01T00:00:00Z" },
      ],
      profiles: [
        { user_id: U_ADMIN, email: "owner@example.com", account_id: A_ADMIN, account_role: "owner" },
        { user_id: U_C1, email: "c1@example.com", account_id: A_C1, account_role: "owner" },
        { user_id: U_LEFT, email: "left@example.com", account_id: A_C1, account_role: "agent" },
      ],
      whatsapp_config: [
        { account_id: A_C1, status: "connected", meta_app_id: "123456789", last_registration_error: null },
      ],
      conversations: [
        { account_id: A_C1, last_inbound_at: "2026-12-10T09:00:00Z" },
        { account_id: A_C1, last_inbound_at: "2026-12-14T09:00:00Z" },
        { account_id: A_C1, last_inbound_at: null },
        { account_id: A_ADMIN, last_inbound_at: "2026-12-15T08:00:00Z" },
      ],
      ai_configs: [{ account_id: A_C1, is_active: true, auto_reply_enabled: true }],
      ai_usage_log: [
        { account_id: A_C1, mode: "auto_reply", created_at: "2026-12-01T00:00:00.000Z" },
        { account_id: A_C1, mode: "auto_reply", created_at: "2026-12-14T12:00:00Z" },
        { account_id: A_C1, mode: "auto_reply", created_at: "2026-11-30T23:59:59Z" },
        { account_id: A_C1, mode: "draft", created_at: "2026-12-14T12:00:00Z" },
      ],
      meta_capi_config: [{ account_id: A_C1, is_enabled: true }],
      capi_events_log: [
        { account_id: A_C1, status: "failed", error_message: "old failure", created_at: "2026-12-01T00:00:00Z" },
        { account_id: A_C1, status: "failed", error_message: "Invalid dataset", created_at: "2026-12-12T00:00:00Z" },
        { account_id: A_C1, status: "sent", error_message: null, created_at: "2026-12-13T00:00:00Z" },
      ],
    },
    users: [
      { id: U_ADMIN, email: "owner@example.com", last_sign_in_at: "2026-12-15T07:00:00Z", app_metadata: {} },
      { id: U_C1, email: "c1@example.com", last_sign_in_at: null, app_metadata: { must_change_password: true } },
      { id: U_LEFT, email: "left@example.com", last_sign_in_at: null, app_metadata: {} },
    ],
  });
}

function postReq(body: unknown) {
  return new Request("https://crm.example.com/api/admin/clients", {
    method: "POST",
    headers: { "content-type": "application/json", host: "crm.example.com" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  h.db = world();
  h.deny = null;
  h.rateOk = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://crm.example.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/admin/clients", () => {
  it("refuses a non-admin with 403", async () => {
    h.deny = new ForbiddenError();
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("rate limits with adminAction keyed by the caller", async () => {
    await GET();
    expect(checkRateLimit).toHaveBeenCalledWith(`admin:${U_ADMIN}`, RATE_LIMITS.adminAction);
    h.rateOk = false;
    const res = await GET();
    expect(res.status).toBe(429);
  });

  it("lists accounts, leaving out leftover personal accounts and owner-less accounts", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const { clients } = await res.json();
    expect(clients.map((c: { accountId: string }) => c.accountId)).toEqual([A_ADMIN, A_C1]);
  });

  it("marks the caller's own account isYou and platform-admin owned", async () => {
    const { clients } = await (await GET()).json();
    const mine = clients.find((c: { accountId: string }) => c.accountId === A_ADMIN);
    expect(mine).toMatchObject({
      isYou: true,
      isPlatformAdmin: true,
      ownerEmail: "owner@example.com",
      lastLoginAt: "2026-12-15T07:00:00Z",
      lastInboundAt: "2026-12-15T08:00:00Z",
      teamSize: 1,
      whatsappConnected: false,
      ownMetaApp: false,
      aiActive: false,
      aiAutoReply: false,
      aiRepliesThisMonth: 0,
      capiEnabled: false,
      status: "active",
    });
  });

  it("builds the full health row for a client", async () => {
    const { clients } = await (await GET()).json();
    const c1 = clients.find((c: { accountId: string }) => c.accountId === A_C1);
    expect(c1).toEqual({
      accountId: A_C1,
      name: "Client One",
      ownerUserId: U_C1,
      ownerEmail: "c1@example.com",
      isYou: false,
      isPlatformAdmin: false,
      teamSize: 2,
      lastLoginAt: null,
      lastInboundAt: "2026-12-14T09:00:00Z",
      whatsappConnected: true,
      ownMetaApp: true,
      aiActive: true,
      aiAutoReply: true,
      aiRepliesThisMonth: 2,
      capiEnabled: true,
      status: "password_pending",
      checklist: { passwordChanged: false, whatsapp: true, ai: true, metaEvents: true },
      lastError: "Invalid dataset",
    });
  });
});

describe("POST /api/admin/clients", () => {
  it("refuses a non-admin with 403", async () => {
    h.deny = new ForbiddenError();
    const res = await POST(postReq({ name: "New", email: "new@example.com" }));
    expect(res.status).toBe(403);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("creates a confirmed user with a forced password change and answers 201 once", async () => {
    const res = await POST(postReq({ name: "  New Client ", email: " New@Example.com " }));
    expect(res.status).toBe(201);
    const body = await res.json();

    const create = h.db.state.authCalls.find((c) => c.method === "createUser");
    expect(create?.args[0]).toEqual({
      email: "new@example.com",
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: "New Client" },
      app_metadata: { must_change_password: true },
    });

    expect(body.password).toMatch(PASSWORD_RE);
    expect(body.email).toBe("new@example.com");
    expect(body.loginUrl).toBe("https://crm.example.com/login");
    const account = h.db.tables.accounts.find((a) => a.id === body.accountId);
    expect(account?.name).toBe("New Client");
    expect(Object.keys(body).sort()).toEqual(["accountId", "email", "loginUrl", "password"]);
  });

  it("rate limits with adminAction keyed by the caller", async () => {
    h.rateOk = false;
    const res = await POST(postReq({ name: "New", email: "new@example.com" }));
    expect(res.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith(`admin:${U_ADMIN}`, RATE_LIMITS.adminAction);
    expect(h.db.authMethods()).toEqual([]);
  });

  it.each([
    [{ name: "New", email: "not-an-email" }],
    [{ name: "New", email: "" }],
    [{ name: "", email: "new@example.com" }],
    [{ name: "   ", email: "new@example.com" }],
    [{ email: "new@example.com" }],
    [{ name: 42, email: "new@example.com" }],
    ["not json"],
  ])("answers 400 for %j", async (body) => {
    const res = await POST(postReq(body));
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("answers 409 when the email is already registered, without deleting anyone", async () => {
    h.db.state.createUserError = {
      message: "A user with this email address has already been registered",
      code: "email_exists",
      status: 422,
    };
    const accountsBefore = h.db.tables.accounts.length;
    const res = await POST(postReq({ name: "Dup", email: "c1@example.com" }));
    expect(res.status).toBe(409);
    expect(typeof (await res.json()).error).toBe("string");
    expect(h.db.authMethods()).not.toContain("deleteUser");
    expect(h.db.tables.accounts.length).toBe(accountsBefore);
  });

  it("deletes the auth user and answers 500 when the signup trigger left no profile/account", async () => {
    h.db.state.skipSignupTrigger = true;
    const res = await POST(postReq({ name: "Broken", email: "broken@example.com" }));
    expect(res.status).toBe(500);
    expect(h.db.authMethods()).toEqual(["createUser", "deleteUser"]);
    // The user createUser made is the one deleted again.
    expect(h.db.users.size).toBe(3);
    const body = await res.json();
    expect(body.password).toBeUndefined();
  });

  it("deletes the half-made account before the auth user when the profile is missing", async () => {
    h.db.state.skipSignupProfile = true;
    const accountsBefore = h.db.tables.accounts.length;
    const res = await POST(postReq({ name: "Half", email: "half@example.com" }));
    expect(res.status).toBe(500);
    // accounts.owner_user_id is ON DELETE RESTRICT: the account must go first.
    expect(h.db.tables.accounts.length).toBe(accountsBefore);
    expect(h.db.users.size).toBe(3);
    expect((await res.json()).password).toBeUndefined();
  });

  it("answers 500 for any other createUser error", async () => {
    h.db.state.createUserError = { message: "Database error creating new user", status: 500 };
    const res = await POST(postReq({ name: "X", email: "x@example.com" }));
    expect(res.status).toBe(500);
  });
});
