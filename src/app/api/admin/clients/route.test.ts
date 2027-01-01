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
    requireAgency: vi.fn(async () => {
      if (h.deny) throw h.deny;
      return { userId: U_ADMIN, agency: { id: "ag-1", name: "Agency", role: "owner", panel: {} }, db: h.db.client };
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
    const res = await GET(new Request("https://crm.example.com/api/admin/clients"));
    expect(res.status).toBe(403);
  });

  it("rate limits reading apart from changing, keyed by the caller", async () => {
    await GET(new Request("https://crm.example.com/api/admin/clients"));
    expect(checkRateLimit).toHaveBeenCalledWith(`admin-read:${U_ADMIN}`, RATE_LIMITS.adminRead);
    h.rateOk = false;
    const res = await GET(new Request("https://crm.example.com/api/admin/clients"));
    expect(res.status).toBe(429);
  });

  it("turns the rows of agency_clients() into the list, with what is wrong", async () => {
    const row = {
      account_id: A_C1, name: "Client One", owner_user_id: U_C1, owner_email: "c1@example.com", contact_phone: "+91 98765 43210",
      disabled_at: null, last_login_at: null, protected: false,
      team_size: 2, leads: 10, leads_30: 4, waiting: 3, last_inbound_at: "2026-12-14T09:00:00Z",
      package: "Basic", features: { ai_replies: "off" },
      health: {
        whatsapp: { status: "connected", alert: "payment", since: "2026-12-14T09:00:00Z", detail: "Card declined", error: null, ownApp: true },
        ai: null, pages: [], adAccount: null, googleAds: false, events: null, store: null,
      },
    };
    h.db.rpcs.agency_clients = (a) =>
      a.p_user === U_ADMIN ? [{ ...row, account_id: A_ADMIN, protected: true }, row] : [];
    const { clients, agency } = await (await GET(new Request("https://crm.example.com/api/admin/clients"))).json();
    expect(agency.name).toBe("Agency");
    expect(clients[0]).toMatchObject({ isYou: true, isProtected: true });
    expect(clients[1]).toMatchObject({
      accountId: A_C1, isYou: false, isProtected: false, newLeads: 4, waiting: 3, phone: "+91 98765 43210", package: "Basic",
      problems: [{ key: "whatsappStopped", reason: "payment", detail: "Card declined" }, { key: "neverSignedIn" }],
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

  it("creates a confirmed user and answers 201 once", async () => {
    const res = await POST(postReq({ name: "  New Client ", email: " New@Example.com " }));
    expect(res.status).toBe(201);
    const body = await res.json();

    const create = h.db.state.authCalls.find((c) => c.method === "createUser");
    expect(create?.args[0]).toEqual({
      email: "new@example.com",
      app_metadata: { temp_password: true },
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: "New Client" },
    });

    expect(body.password).toMatch(PASSWORD_RE);
    expect(body.email).toBe("new@example.com");
    expect(body.loginUrl).toBe("https://crm.example.com/login");
    const account = h.db.tables.accounts.find((a) => a.id === body.accountId);
    expect(account).toMatchObject({ name: "New Client", agency_id: "ag-1" });
    expect(Object.keys(body).sort()).toEqual(["accountId", "email", "loginUrl", "password", "setupFailed"]);
  });

  it("makes no login when the plan is full", async () => {
    h.db.rpcs.agency_plan = () => ({ mayAdd: false, overdue: false });
    const res = await POST(postReq({ name: "New", email: "new@example.com" }));
    expect(res.status).toBe(409);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("copies the set-up first and gives the package after it", async () => {
    const ran: string[] = [];
    h.db.rpcs.copy_setup = (a) => ran.push(`copy ${a.p_from}`);
    h.db.rpcs.set_account_features = (a) => ran.push(`features ${JSON.stringify(a.p_features)}`);
    h.db.tables.agency_packages = [
      { id: "pk-1", agency_id: "ag-1", name: "Basic", features: { drip: "off" }, hidden: [], labels: {}, created_at: "2026-01-01" },
    ];
    const res = await POST(postReq({ name: "New", email: "new@example.com", packageId: "pk-1", copyFrom: A_C1 }));
    expect(await res.json()).toMatchObject({ setupFailed: false });
    expect(ran).toEqual([`copy ${A_C1}`, 'features {"drip":"off"}']);
    expect((await POST(postReq({ name: "New", email: "b@example.com", packageId: "pk-2" }))).status).toBe(404);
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
