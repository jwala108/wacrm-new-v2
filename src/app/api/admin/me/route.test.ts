import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: null as { id: string; app_metadata: Record<string, unknown> } | null,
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
              : table === "accounts" ? { id: "a-1" }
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
  it("says nothing when not signed in", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ agency: null, isPlatformAdmin: false, ownLogin: null, tempPassword: false });
  });

  it("offers a client, and not an agency, a password of their own", async () => {
    h.user = { id: "u-client", app_metadata: { temp_password: true } };
    expect(await (await GET()).json()).toEqual({ agency: null, isPlatformAdmin: false, ownLogin: "password", tempPassword: true });
  });

  it("is true for a platform admin", async () => {
    h.user = { id: "u-admin", app_metadata: {} };
    expect(await (await GET()).json()).toMatchObject({ agency: null, isPlatformAdmin: true, ownLogin: "all" });
  });

  it("names the agency of its people, unless it is blocked", async () => {
    h.user = { id: "u-agency", app_metadata: {} };
    expect(await (await GET()).json()).toMatchObject({
      agency: { id: "ag-1", name: "Agency", role: "staff" },
      isPlatformAdmin: false,
      ownLogin: null,
    });
    h.disabledAt = "2026-12-01T00:00:00Z";
    expect(await (await GET()).json()).toMatchObject({ agency: null, isPlatformAdmin: false, ownLogin: null });
  });
});
