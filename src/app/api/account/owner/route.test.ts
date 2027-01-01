import { beforeEach, describe, expect, it, vi } from "vitest";

const ctx = { userId: "agency-person", accountId: "client", visiting: true };
const writes: { table: string; values: unknown; where: Record<string, unknown> }[] = [];

vi.mock("@/lib/auth/account", async (original) => ({
  ...(await original<typeof import("@/lib/auth/account")>()),
  requireRole: async () => ctx,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
  RATE_LIMITS: {},
}));
vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const where: Record<string, unknown> = {};
      const query = {
        select: () => query,
        update: (values: unknown) => (writes.push({ table, values, where }), query),
        eq: (column: string, value: unknown) => ((where[column] = value), query),
        single: async () => ({ data: { owner_user_id: "client-owner" }, error: null }),
      };
      return query;
    },
  }),
}));

import { PATCH } from "./route";

const send = (fields: Record<string, string>) => {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return PATCH(new Request("http://crm.test/api/account/owner", { method: "PATCH", body }));
};

describe("PATCH /api/account/owner", () => {
  beforeEach(() => {
    writes.length = 0;
    ctx.visiting = true;
  });

  it("changes the client's owner, not the person who has the client open", async () => {
    expect((await send({ accountId: "client", name: " Sachin Kumar " })).status).toBe(200);
    expect(writes).toEqual([
      { table: "profiles", values: { full_name: "Sachin Kumar" }, where: { user_id: "client-owner", account_id: "client" } },
    ]);
  });

  it("changes nothing when the client is no longer open", async () => {
    expect((await send({ accountId: "another", name: "X" })).status).toBe(403);
    ctx.visiting = false;
    expect((await send({ accountId: "client", name: "X" })).status).toBe(403);
    expect(writes).toEqual([]);
  });
});
