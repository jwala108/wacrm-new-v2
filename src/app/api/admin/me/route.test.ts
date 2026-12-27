import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  admins: [] as string[],
  disabledAt: null as string | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      let id: unknown;
      const b = {
        select: () => b,
        eq: (_c: string, v: unknown) => {
          id = v;
          return b;
        },
        maybeSingle: async () => ({
          data:
            table === "agency_members"
              ? id === "u-agency"
                ? { role: "staff", agency: { id: "ag-1", name: "Agency", disabled_at: h.disabledAt } }
                : null
              : h.admins.includes(id as string)
                ? { user_id: id }
                : null,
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
  h.disabledAt = null;
});

describe("GET /api/admin/me", () => {
  it("is false when not signed in", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ agency: null, isPlatformAdmin: false });
  });

  it("is false for an ordinary user", async () => {
    h.user = { id: "u-client" };
    expect(await (await GET()).json()).toEqual({ agency: null, isPlatformAdmin: false });
  });

  it("is true for a platform admin", async () => {
    h.user = { id: "u-admin" };
    expect(await (await GET()).json()).toEqual({ agency: null, isPlatformAdmin: true });
  });

  it("names the agency of its people, unless it is blocked", async () => {
    h.user = { id: "u-agency" };
    expect(await (await GET()).json()).toEqual({
      agency: { id: "ag-1", name: "Agency", role: "staff" },
      isPlatformAdmin: false,
    });
    h.disabledAt = "2026-12-01T00:00:00Z";
    expect(await (await GET()).json()).toEqual({ agency: null, isPlatformAdmin: false });
  });
});
