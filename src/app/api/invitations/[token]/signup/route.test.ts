import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashInviteToken } from "@/lib/auth/invitations";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

const h = vi.hoisted(() => ({
  peek: { data: null as unknown, error: null as unknown },
  create: { data: { user: null as unknown }, error: null as unknown },
  rateOk: true,
  rpc: null as unknown as ReturnType<typeof vi.fn>,
  createUser: null as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc: h.rpc })),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: vi.fn(() => ({ auth: { admin: { createUser: h.createUser } } })),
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
const VALID_PEEK = {
  ok: true,
  account_name: "Acme",
  role: "agent",
  expires_at: "2027-01-01T00:00:00Z",
};

function call(body: unknown, token = TOKEN) {
  const req = new Request(`http://localhost/api/invitations/${token}/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

const GOOD = { full_name: "  Ana Lima  ", email: "Ana@Example.com", password: "s3cret-pass" };

beforeEach(() => {
  h.rateOk = true;
  h.peek = { data: VALID_PEEK, error: null };
  h.create = { data: { user: { id: "u1" } }, error: null };
  h.rpc = vi.fn(async () => h.peek);
  h.createUser = vi.fn(async () => h.create);
  vi.mocked(checkRateLimit).mockClear();
});

describe("POST /api/invitations/[token]/signup", () => {
  it("creates a confirmed user for a valid invite", async () => {
    const res = await call(GOOD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.rpc).toHaveBeenCalledWith("peek_invitation", {
      p_token_hash: hashInviteToken(TOKEN),
    });
    expect(h.createUser).toHaveBeenCalledWith({
      email: "ana@example.com",
      password: "s3cret-pass",
      email_confirm: true,
      user_metadata: { full_name: "Ana Lima" },
    });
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
    expect(h.createUser).toHaveBeenCalledTimes(1);
  });

  it.each(["not_found", "expired", "used"])(
    "refuses a %s invite with 400 and creates no user",
    async (reason) => {
      h.peek = { data: { ok: false, reason }, error: null };
      const res = await call(GOOD);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toEqual(expect.any(String));
      expect(h.createUser).not.toHaveBeenCalled();
    },
  );

  it("refuses with 500 and creates no user when the peek RPC errors", async () => {
    h.peek = { data: null, error: { message: "boom", code: "XX000" } };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("returns 409 when the email is already registered", async () => {
    h.create = {
      data: { user: null },
      error: { message: "A user with this email address has already been registered", code: "email_exists" },
    };
    const res = await call(GOOD);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toEqual(expect.any(String));
  });

  it("returns 500 on any other createUser error", async () => {
    h.create = { data: { user: null }, error: { message: "db down", code: "unexpected_failure" } };
    const res = await call(GOOD);
    expect(res.status).toBe(500);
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
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON body with 400", async () => {
    const res = await call("{nope");
    expect(res.status).toBe(400);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("never logs the password", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.create = { data: { user: null }, error: { message: "db down", code: "unexpected_failure" } };
    await call(GOOD);
    h.peek = { data: null, error: { message: "boom" } };
    await call(GOOD);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain(GOOD.password);
    spy.mockRestore();
  });
});
