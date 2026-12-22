import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  updateError: null as { message: string } | null,
  updateCalls: [] as Array<{ id: string; attrs: Record<string, unknown> }>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: Record<string, unknown>) => {
          h.updateCalls.push({ id, attrs });
          return { data: { user: { id } }, error: h.updateError };
        },
      },
    },
  }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("https://app.test/api/account/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  h.user = { id: "u-client" };
  h.updateError = null;
  h.updateCalls = [];
});

describe("POST /api/account/password", () => {
  it("is 401 without a session", async () => {
    h.user = null;
    const res = await post({ password: "long-enough-pw" });
    expect(res.status).toBe(401);
    expect(h.updateCalls).toHaveLength(0);
  });

  it("is 400 for a password shorter than 8 characters", async () => {
    const res = await post({ password: "short12" });
    expect(res.status).toBe(400);
    expect(h.updateCalls).toHaveLength(0);
  });

  it.each([{}, { password: 12345678 }, "not json"])(
    "is 400 for a missing or non-string password (%j)",
    async (body) => {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(h.updateCalls).toHaveLength(0);
    },
  );

  it("sets the password and clears the flag", async () => {
    const res = await post({ password: "my-new-password" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.updateCalls).toEqual([
      {
        id: "u-client",
        attrs: {
          password: "my-new-password",
          app_metadata: { must_change_password: false },
        },
      },
    ]);
  });

  it("is 500 when the update fails, without echoing the password", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.updateError = { message: "boom" };
    const res = await post({ password: "my-new-password" });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("my-new-password");
    for (const call of spy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("my-new-password");
    }
    spy.mockRestore();
  });
});
