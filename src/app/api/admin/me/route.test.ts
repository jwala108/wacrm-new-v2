import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  admins: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: () => {
      let id: unknown;
      const b = {
        select: () => b,
        eq: (_c: string, v: unknown) => {
          id = v;
          return b;
        },
        maybeSingle: async () => ({
          data: h.admins.includes(id as string) ? { user_id: id } : null,
          error: null,
        }),
      };
      return b;
    },
  }),
}));

import { GET } from "./route";

beforeEach(() => {
  h.user = null;
  h.admins = ["u-admin"];
});

describe("GET /api/admin/me", () => {
  it("is false when not signed in", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ isPlatformAdmin: false });
  });

  it("is false for an ordinary user", async () => {
    h.user = { id: "u-client" };
    expect(await (await GET()).json()).toEqual({ isPlatformAdmin: false });
  });

  it("is true for a platform admin", async () => {
    h.user = { id: "u-admin" };
    expect(await (await GET()).json()).toEqual({ isPlatformAdmin: true });
  });
});
