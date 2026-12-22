import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError } from "@/lib/auth/account";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { createFakeAdminDb, type FakeAdminDb } from "../../fake-admin-db.test-utils";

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

import { POST as blockPOST } from "./block/route";
import { POST as openPOST } from "./open/route";
import { POST as passwordPOST } from "./password/route";

const U_ADMIN = "00000000-0000-4000-8000-00000000000a";
const A_ADMIN = "aaaaaaaa-0000-4000-8000-00000000000a";
const U_ADMIN2 = "00000000-0000-4000-8000-00000000000b";
const A_ADMIN2 = "aaaaaaaa-0000-4000-8000-00000000000b";
const U_C1 = "00000000-0000-4000-8000-000000000001";
const U_C1B = "00000000-0000-4000-8000-0000000000b1";
const A_C1 = "aaaaaaaa-0000-4000-8000-000000000001";
const U_C2 = "00000000-0000-4000-8000-000000000002";
const A_C2 = "aaaaaaaa-0000-4000-8000-000000000002";
const U_C3 = "00000000-0000-4000-8000-000000000003";
const A_C3 = "aaaaaaaa-0000-4000-8000-000000000003";
const A_MISSING = "aaaaaaaa-0000-4000-8000-0000000000ff";

const PASSWORD_RE =
  /^[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}$/;
const NOW = "2026-12-15T10:00:00.000Z";

function world() {
  return createFakeAdminDb({
    tables: {
      platform_admins: [{ user_id: U_ADMIN }, { user_id: U_ADMIN2 }],
      accounts: [
        { id: A_ADMIN, name: "Owner HQ", owner_user_id: U_ADMIN, disabled_at: null },
        { id: A_ADMIN2, name: "Partner", owner_user_id: U_ADMIN2, disabled_at: null },
        { id: A_C1, name: "Client One", owner_user_id: U_C1, disabled_at: null },
        { id: A_C2, name: "Blocked", owner_user_id: U_C2, disabled_at: "2026-12-01T00:00:00Z" },
        { id: A_C3, name: "Pending", owner_user_id: U_C3, disabled_at: null },
      ],
      profiles: [
        { user_id: U_ADMIN, email: "owner@example.com", account_id: A_ADMIN, account_role: "owner" },
        { user_id: U_ADMIN2, email: "partner@example.com", account_id: A_ADMIN2, account_role: "owner" },
        { user_id: U_C1, email: "c1@example.com", account_id: A_C1, account_role: "owner" },
        { user_id: U_C1B, email: "c1b@example.com", account_id: A_C1, account_role: "agent" },
        { user_id: U_C2, email: "c2@example.com", account_id: A_C2, account_role: "owner" },
        { user_id: U_C3, email: "c3@example.com", account_id: A_C3, account_role: "owner" },
      ],
      admin_access_log: [],
    },
    users: [
      { id: U_ADMIN, email: "owner@example.com", app_metadata: {} },
      { id: U_ADMIN2, email: "partner@example.com", app_metadata: {} },
      { id: U_C1, email: "c1@example.com", app_metadata: { must_change_password: false } },
      { id: U_C1B, email: "c1b@example.com", app_metadata: {} },
      { id: U_C2, email: "c2@example.com", app_metadata: {} },
      { id: U_C3, email: "c3@example.com", app_metadata: { must_change_password: true } },
    ],
  });
}

type Handler = (
  req: Request,
  ctx: { params: Promise<{ accountId: string }> },
) => Promise<Response>;

function call(handler: Handler, accountId: string, body: unknown = {}) {
  const req = new Request(`https://crm.example.com/api/admin/clients/${accountId}/x`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "crm.example.com" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return handler(req, { params: Promise.resolve({ accountId }) });
}

const routes: [string, Handler, unknown][] = [
  ["password", passwordPOST, {}],
  ["block", blockPOST, { blocked: true }],
  ["open", openPOST, {}],
];

beforeEach(() => {
  h.db = world();
  h.deny = null;
  h.rateOk = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://crm.example.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(routes)("POST %s: shared guards", (_name, handler, body) => {
  it("refuses a non-admin with 403", async () => {
    h.deny = new ForbiddenError();
    const res = await call(handler, A_C1, body);
    expect(res.status).toBe(403);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("answers 400 for a non-UUID accountId", async () => {
    const res = await call(handler, "not-a-uuid", body);
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("rate limits with adminAction keyed by the caller", async () => {
    h.rateOk = false;
    const res = await call(handler, A_C1, body);
    expect(res.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith(`admin:${U_ADMIN}`, RATE_LIMITS.adminAction);
    expect(h.db.authMethods()).toEqual([]);
  });

  it("answers 404 for an unknown account", async () => {
    const res = await call(handler, A_MISSING, body);
    expect(res.status).toBe(404);
    expect(h.db.state.writes).toEqual([]);
  });

  // Review Focus 4
  it.each([
    ["the caller's own account", A_ADMIN],
    ["another platform admin's account", A_ADMIN2],
  ])("answers 400 for %s with no auth.admin call and no write", async (_label, accountId) => {
    const res = await call(handler, accountId, body);
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).toEqual([]);
    expect(h.db.state.writes).toEqual([]);
  });

  it("treats the account the caller's profile belongs to as their own", async () => {
    // The caller joined C1's team: C1 is now their own account.
    h.db.tables.profiles.find((p) => p.user_id === U_ADMIN)!.account_id = A_C1;
    const res = await call(handler, A_C1, body);
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).toEqual([]);
    expect(h.db.state.writes).toEqual([]);
  });
});

describe("POST password", () => {
  it("sets a new temporary password with the forced change and returns it once", async () => {
    const res = await call(passwordPOST, A_C1);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      email: "c1@example.com",
      password: expect.stringMatching(PASSWORD_RE),
      loginUrl: "https://crm.example.com/login",
    });
    const update = h.db.state.authCalls.find((c) => c.method === "updateUserById");
    expect(update?.args).toEqual([
      U_C1,
      { password: body.password, app_metadata: { must_change_password: true } },
    ]);
  });

  it("answers 500 when the update fails", async () => {
    h.db.state.failAuth.add("updateUserById");
    const res = await call(passwordPOST, A_C1);
    expect(res.status).toBe(500);
    expect((await res.json()).password).toBeUndefined();
  });
});

describe("POST block", () => {
  it("blocks: sets disabled_at and bans every member", async () => {
    const res = await call(blockPOST, A_C1, { blocked: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ blocked: true });
    expect(h.db.tables.accounts.find((a) => a.id === A_C1)?.disabled_at).toBe(NOW);
    const bans = h.db.state.authCalls
      .filter((c) => c.method === "updateUserById")
      .map((c) => c.args);
    expect(bans).toHaveLength(2);
    expect(bans).toEqual(
      expect.arrayContaining([
        [U_C1, { ban_duration: "876000h" }],
        [U_C1B, { ban_duration: "876000h" }],
      ]),
    );
  });

  it("unblocks: clears disabled_at and lifts the ban", async () => {
    const res = await call(blockPOST, A_C2, { blocked: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ blocked: false });
    expect(h.db.tables.accounts.find((a) => a.id === A_C2)?.disabled_at).toBeNull();
    const bans = h.db.state.authCalls
      .filter((c) => c.method === "updateUserById")
      .map((c) => c.args);
    expect(bans).toEqual([[U_C2, { ban_duration: "none" }]]);
  });

  it.each([[{}], [{ blocked: "yes" }], [{ blocked: 1 }], ["nope"]])(
    "answers 400 for body %j",
    async (body) => {
      const res = await call(blockPOST, A_C1, body);
      expect(res.status).toBe(400);
      expect(h.db.authMethods()).toEqual([]);
      expect(h.db.state.writes).toEqual([]);
    },
  );

  it("answers 500 when a ban fails", async () => {
    h.db.state.failAuth.add("updateUserById");
    const res = await call(blockPOST, A_C1, { blocked: true });
    expect(res.status).toBe(500);
  });

  it("unblock lifts the bans first: a failed lift leaves the account blocked", async () => {
    h.db.state.failAuth.add("updateUserById");
    const res = await call(blockPOST, A_C2, { blocked: false });
    expect(res.status).toBe(500);
    expect(h.db.tables.accounts.find((a) => a.id === A_C2)?.disabled_at).toBe(
      "2026-12-01T00:00:00Z",
    );
    expect(h.db.state.writes.filter((w) => w.table === "accounts")).toEqual([]);
  });

  it("does not ban a team member who is a platform admin", async () => {
    h.db.tables.platform_admins.push({ user_id: U_C1B });
    const res = await call(blockPOST, A_C1, { blocked: true });
    expect(res.status).toBe(200);
    const bans = h.db.state.authCalls
      .filter((c) => c.method === "updateUserById")
      .map((c) => c.args);
    expect(bans).toEqual([[U_C1, { ban_duration: "876000h" }]]);
  });
});

describe("POST open", () => {
  it("mints a magic link to the client's dashboard and logs the access", async () => {
    const res = await call(openPOST, A_C1);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url:
        "https://crm.example.com/auth/callback?token_hash=hashed-token-123&type=magiclink&next=%2Fdashboard",
    });
    const link = h.db.state.authCalls.find((c) => c.method === "generateLink");
    expect(link?.args).toEqual([{ type: "magiclink", email: "c1@example.com" }]);
    expect(h.db.tables.admin_access_log).toEqual([
      { account_id: A_C1, admin_user_id: U_ADMIN },
    ]);
  });

  it("refuses a blocked account with 400", async () => {
    const res = await call(openPOST, A_C2);
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).not.toContain("generateLink");
    expect(h.db.tables.admin_access_log).toEqual([]);
  });

  it("refuses a pending password with 400", async () => {
    const res = await call(openPOST, A_C3);
    expect(res.status).toBe(400);
    expect(h.db.authMethods()).not.toContain("generateLink");
    expect(h.db.tables.admin_access_log).toEqual([]);
  });

  it("answers 500 without a link when the access log insert fails", async () => {
    h.db.state.failInsert.add("admin_access_log");
    const res = await call(openPOST, A_C1);
    expect(res.status).toBe(500);
    expect((await res.json()).url).toBeUndefined();
  });

  it("answers 500 when generateLink fails", async () => {
    h.db.state.failAuth.add("generateLink");
    const res = await call(openPOST, A_C1);
    expect(res.status).toBe(500);
    expect(h.db.tables.admin_access_log).toEqual([]);
  });
});
