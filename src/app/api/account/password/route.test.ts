import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  may: "all" as "all" | "password" | null,
  signInError: null as { message: string } | null,
  change: vi.fn(async (..._args: unknown[]) => null),
}));

vi.mock("@/lib/admin/platform-admin", () => ({
  requireUser: async () => ({
    userId: "me", db: { auth: { admin: { getUserById: async () => ({ data: { user: { email: "me@example.com" } }, error: null }) } } },
  }),
}));
vi.mock("@/lib/admin/change-login", () => ({ changeLogin: h.change, mayChangeOwn: async () => h.may }));
vi.mock("@/lib/rate-limit", async (real) => ({ ...(await real<object>()), checkRateLimit: async () => ({ success: true }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { signInWithPassword: async () => ({ error: h.signInError }) } }),
}));

import { POST } from "./route";

const post = (body: unknown) => POST(new Request("https://crm.test/api/account/password", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/account/password", () => {
  beforeEach(() => {
    h.may = "all";
    h.signInError = null;
    h.change.mockClear();
  });

  it("lets a client change the password but not the email", async () => {
    h.may = "password";
    expect((await post({ current: "old-pass", email: "new@example.com", password: "new-password" })).status).toBe(403);
    expect(h.change).not.toHaveBeenCalled();
    expect((await post({ current: "old-pass", password: "new-password" })).status).toBe(200);
  });

  it("is not for who has somebody else to ask", async () => {
    h.may = null;
    expect((await post({ current: "old-pass", password: "new-password" })).status).toBe(403);
    expect(h.change).not.toHaveBeenCalled();
  });

  it("changes the password or the email with the current password", async () => {
    expect((await post({ current: "old-pass", password: "new-password" })).status).toBe(200);
    expect((await post({ current: "old-pass", email: " New@Example.com" })).status).toBe(200);
    expect(h.change.mock.calls.map((c) => c.slice(1))).toEqual([
      ["me", "me", { password: "new-password" }],
      ["me", "me", { email: "new@example.com" }],
    ]);
  });

  it("refuses a wrong current password, a short new one and a bad email", async () => {
    expect((await post({ current: "x", password: "short" })).status).toBe(400);
    expect((await post({ current: "x", email: "nope" })).status).toBe(400);
    h.signInError = { message: "Invalid login credentials" };
    expect((await post({ current: "wrong", password: "new-password" })).status).toBe(403);
    expect(h.change).not.toHaveBeenCalled();
  });
});
