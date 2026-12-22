import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashInviteToken } from "@/lib/auth/invitations";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  createFakeAdminDb,
  type FakeAdminDb,
} from "@/app/api/admin/fake-admin-db.test-utils";

const ACCESS_TOKEN = "eyJ-access-token-SECRET";
const REFRESH_TOKEN = "refresh-token-SECRET";

type RpcResult = { data: unknown; error: { message: string; code?: string } | null };

const h = vi.hoisted(() => ({
  db: null as unknown as FakeAdminDb,
  /** The invitation the RPCs see. */
  invite: { exists: true, expired: false, accepted: false },
  peekError: null as { message: string; code?: string } | null,
  signInError: null as { message: string } | null,
  /** Overrides the redeem RPC's outcome. */
  redeemOverride: null as RpcResult | null,
  rateOk: true,
  calls: [] as string[],
  createdIds: [] as string[],
  statelessOpts: [] as unknown[],
  peekRpc: null as unknown as ReturnType<typeof vi.fn>,
  signIn: null as unknown as ReturnType<typeof vi.fn>,
  redeemRpc: null as unknown as ReturnType<typeof vi.fn>,
}));

// Cookie/anon server client: used for peek only.
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc: h.peekRpc })),
}));

// Stateless client the route signs in with to redeem as the new user.
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn((url: string, key: string, opts: unknown) => {
    h.statelessOpts.push({ url, key, opts });
    return { auth: { signInWithPassword: h.signIn }, rpc: h.redeemRpc };
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: vi.fn(() => h.db.client),
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...orig,
    checkRateLimit: vi.fn(() =>
      h.rateOk
        ? { success: true, remaining: 9, reset: Date.now() + 60_000, limit: 10 }
        : { success: false, remaining: 0, reset: Date.now() + 60_000, limit: 10 },
    ),
  };
});

import { POST } from "./route";

const TOKEN = "tok_abc123";
const TEAM_ACCOUNT = "aaaaaaaa-0000-4000-8000-0000000000aa";

function call(body: unknown, token = TOKEN) {
  const req = new Request(`http://localhost/api/invitations/${token}/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

const GOOD = { full_name: "  Ana Lima  ", email: "Ana@Example.com", password: "s3cret-pass" };

function newUserId(): string {
  return h.createdIds.at(-1) ?? "";
}

beforeEach(() => {
  h.db = createFakeAdminDb({ tables: { accounts: [], profiles: [] } });
  h.invite = { exists: true, expired: false, accepted: false };
  h.peekError = null;
  h.signInError = null;
  h.redeemOverride = null;
  h.rateOk = true;
  h.calls = [];
  h.createdIds = [];
  h.statelessOpts = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");

  const origCreate = h.db.client.auth.admin.createUser;
  h.db.client.auth.admin.createUser = (async (attrs: Parameters<typeof origCreate>[0]) => {
    h.calls.push("createUser");
    const res = await origCreate(attrs);
    if (res.data.user) h.createdIds.push(res.data.user.id);
    return res;
  }) as typeof origCreate;

  h.peekRpc = vi.fn(async (): Promise<RpcResult> => {
    h.calls.push("peek");
    if (h.peekError) return { data: null, error: h.peekError };
    const i = h.invite;
    if (!i.exists) return { data: { ok: false, reason: "not_found" }, error: null };
    if (i.accepted) return { data: { ok: false, reason: "used" }, error: null };
    if (i.expired) return { data: { ok: false, reason: "expired" }, error: null };
    return {
      data: { ok: true, account_name: "Acme", role: "agent", expires_at: "2027-01-01T00:00:00Z" },
      error: null,
    };
  });

  h.signIn = vi.fn(async () => {
    h.calls.push("signIn");
    if (h.signInError) return { data: { session: null, user: null }, error: h.signInError };
    return {
      data: {
        session: { access_token: ACCESS_TOKEN, refresh_token: REFRESH_TOKEN },
        user: { id: "whoever" },
      },
      error: null,
    };
  });

  // Mirrors redeem_invitation: moves the profile, consumes the invite,
  // deletes the personal account.
  h.redeemRpc = vi.fn(async (): Promise<RpcResult> => {
    h.calls.push("redeem");
    if (h.redeemOverride) return h.redeemOverride;
    if (h.invite.accepted) {
      return { data: null, error: { message: "Invitation has already been redeemed", code: "22023" } };
    }
    const uid = newUserId();
    const profile = h.db.tables.profiles.find((p) => p.user_id === uid)!;
    const personal = profile.account_id;
    profile.account_id = TEAM_ACCOUNT;
    profile.account_role = "agent";
    h.db.tables.accounts = h.db.tables.accounts.filter((a) => a.id !== personal);
    h.invite.accepted = true;
    return { data: TEAM_ACCOUNT, error: null };
  });

  vi.mocked(checkRateLimit).mockClear();
});

describe("POST /api/invitations/[token]/signup", () => {
  it("creates the user, signs in statelessly, redeems, then answers 200", async () => {
    const res = await call(GOOD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect(h.calls).toEqual(["peek", "createUser", "signIn", "redeem"]);
    expect(h.peekRpc).toHaveBeenCalledWith("peek_invitation", {
      p_token_hash: hashInviteToken(TOKEN),
    });
    expect(h.db.state.authCalls[0]).toEqual({
      method: "createUser",
      args: [
        {
          email: "ana@example.com",
          password: "s3cret-pass",
          email_confirm: true,
          user_metadata: { full_name: "Ana Lima" },
        },
      ],
    });
    expect(h.statelessOpts).toEqual([
      {
        url: "https://proj.supabase.co",
        key: "anon-key",
        opts: { auth: { persistSession: false, autoRefreshToken: false } },
      },
    ]);
    expect(h.signIn).toHaveBeenCalledWith({ email: "ana@example.com", password: "s3cret-pass" });
    expect(h.redeemRpc).toHaveBeenCalledWith("redeem_invitation", {
      p_token_hash: hashInviteToken(TOKEN),
    });
    expect(h.db.authMethods()).not.toContain("deleteUser");
    // No personal CRM left behind for the admin panel to list.
    expect(h.db.tables.accounts).toEqual([]);
  });

  it("never returns the session or tokens", async () => {
    const res = await call(GOOD);
    const text = await res.text();
    expect(text).not.toContain(ACCESS_TOKEN);
    expect(text).not.toContain(REFRESH_TOKEN);
  });

  it("refuses a second sign-up on an already redeemed invite at the peek step", async () => {
    expect((await call(GOOD)).status).toBe(200);
    const res = await call({ ...GOOD, email: "someone-else@example.com" });
    expect(res.status).toBe(400);
    expect(h.calls.filter((c) => c === "createUser")).toHaveLength(1);
    expect(h.db.users.size).toBe(1);
  });

  it("rate-limits per IP with the invitationRedeem limit", async () => {
    await call(GOOD);
    expect(checkRateLimit).toHaveBeenCalledWith(
      expect.stringContaining("unknown"),
      RATE_LIMITS.invitationRedeem,
    );
    h.rateOk = false;
    const res = await call(GOOD);
    expect(res.status).toBe(429);
    expect(h.calls.filter((c) => c === "createUser")).toHaveLength(1);
  });

  it.each([
    ["not_found", { exists: false, expired: false, accepted: false }],
    ["expired", { exists: true, expired: true, accepted: false }],
    ["used", { exists: true, expired: false, accepted: true }],
  ])("refuses a %s invite with 400 and creates no user", async (_reason, invite) => {
    h.invite = invite;
    const res = await call(GOOD);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(h.calls).not.toContain("createUser");
  });

  it("refuses with 500 and creates no user when the peek RPC errors", async () => {
    h.peekError = { message: "boom", code: "XX000" };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.calls).not.toContain("createUser");
  });

  it("returns 409 when the email is already registered", async () => {
    h.db.state.createUserError = {
      message: "A user with this email address has already been registered",
      code: "email_exists",
    };
    const res = await call(GOOD);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(h.calls).not.toContain("signIn");
  });

  it("returns 500 on any other createUser error", async () => {
    h.db.state.createUserError = { message: "db down", code: "unexpected_failure" };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
  });

  it("deletes the new user and answers 500 when the trigger left no profile", async () => {
    h.db.state.skipSignupTrigger = true;
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.db.authMethods()).toContain("deleteUser");
    expect(h.db.users.size).toBe(0);
    expect(h.calls).not.toContain("signIn");
  });

  it("deletes the new user (and its personal account) and answers 500 when sign-in fails", async () => {
    h.signInError = { message: "Invalid login credentials" };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.calls).not.toContain("redeem");
    expect(h.db.authMethods()).toContain("deleteUser");
    expect(h.db.users.size).toBe(0);
    expect(h.db.tables.accounts).toEqual([]);
    expect(h.db.tables.profiles).toEqual([]);
  });

  it("deletes the new user and answers 400 when redeem says the invite was used", async () => {
    h.redeemOverride = {
      data: null,
      error: { message: "Invitation has already been redeemed", code: "22023" },
    };
    const res = await call(GOOD);
    expect(res.status).toBe(400);
    const id = newUserId();
    expect(id).not.toBe("");
    expect(h.db.state.authCalls).toContainEqual({ method: "deleteUser", args: [id] });
    expect(h.db.users.size).toBe(0);
    expect(h.db.tables.accounts).toEqual([]);
  });

  it("deletes the new user and answers 409 on a redeem conflict", async () => {
    h.redeemOverride = {
      data: null,
      error: { message: "You are already a member of this account", code: "23505" },
    };
    const res = await call(GOOD);
    expect(res.status).toBe(409);
    expect(h.db.authMethods()).toContain("deleteUser");
    expect(h.db.users.size).toBe(0);
  });

  it("deletes the new user and answers 500 on any other redeem error", async () => {
    h.redeemOverride = { data: null, error: { message: "Unauthorized", code: "42501" } };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.db.authMethods()).toContain("deleteUser");
    expect(h.db.users.size).toBe(0);
  });

  it("never deletes the inviter's team account when redeem fails", async () => {
    h.db.tables.accounts.push({ id: TEAM_ACCOUNT, name: "Acme", owner_user_id: "inviter", disabled_at: null });
    h.db.tables.profiles.push({ user_id: "inviter", account_id: TEAM_ACCOUNT, account_role: "owner" });
    // Worst case: the profile already moved to the team, then an error came back.
    const realRedeem = h.redeemRpc as unknown as (...args: unknown[]) => Promise<RpcResult>;
    h.redeemRpc = vi.fn(async (...args: unknown[]): Promise<RpcResult> => {
      await realRedeem(...args);
      return { data: null, error: { message: "connection reset", code: "XX000" } };
    });
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.db.authMethods()).toContain("deleteUser");
    expect(h.db.tables.accounts).toEqual([
      { id: TEAM_ACCOUNT, name: "Acme", owner_user_id: "inviter", disabled_at: null },
    ]);
    expect(h.db.tables.profiles.find((p) => p.user_id === "inviter")).toBeDefined();
  });

  it.each([
    ["a short password", { ...GOOD, password: "1234567" }],
    ["a missing password", { full_name: GOOD.full_name, email: GOOD.email }],
    ["a blank name", { ...GOOD, full_name: "   " }],
    ["a name over 100 characters", { ...GOOD, full_name: "x".repeat(101) }],
    ["a malformed email", { ...GOOD, email: "not-an-email" }],
  ])("rejects %s with 400 and creates no user", async (_label, body) => {
    const res = await call(body);
    expect(res.status).toBe(400);
    expect(h.calls).not.toContain("createUser");
  });

  it("rejects a non-JSON body with 400", async () => {
    const res = await call("{nope");
    expect(res.status).toBe(400);
    expect(h.calls).not.toContain("createUser");
  });

  it("never logs the password or tokens on any failure path", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = async (setup: () => void) => {
      h.db = createFakeAdminDb({ tables: { accounts: [], profiles: [] } });
      h.invite = { exists: true, expired: false, accepted: false };
      setup();
      await call(GOOD);
    };
    await run(() => (h.db.state.createUserError = { message: "db down" }));
    await run(() => (h.peekError = { message: "boom" }));
    h.peekError = null;
    await run(() => (h.db.state.skipSignupTrigger = true));
    await run(() => (h.signInError = { message: "nope" }));
    h.signInError = null;
    await run(() => (h.redeemOverride = { data: null, error: { message: "x", code: "XX000" } }));
    await run(() => h.db.state.failDelete.add("accounts"));
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain(GOOD.password);
    expect(logged).not.toContain(ACCESS_TOKEN);
    expect(logged).not.toContain(REFRESH_TOKEN);
    spy.mockRestore();
  });
});
