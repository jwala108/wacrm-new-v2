import { beforeEach, describe, expect, it, vi } from "vitest";

const state: {
  user: { id: string; email?: string } | null;
  adminRow: { user_id: string } | null;
  queried: { table?: string; eq?: [string, unknown] };
} = { user: null, adminRow: null, queried: {} };

const adminDb = {
  from(table: string) {
    state.queried.table = table;
    const builder = {
      select() {
        return builder;
      },
      eq(col: string, val: unknown) {
        state.queried.eq = [col, val];
        return builder;
      },
      maybeSingle() {
        return Promise.resolve({ data: state.adminRow, error: null });
      },
    };
    return builder;
  },
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => adminDb,
}));

import { ForbiddenError, UnauthorizedError } from "@/lib/auth/account";
import { requirePlatformAdmin } from "./platform-admin";

beforeEach(() => {
  state.user = null;
  state.adminRow = null;
  state.queried = {};
});

describe("requirePlatformAdmin", () => {
  it("throws UnauthorizedError when there is no session", async () => {
    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("throws ForbiddenError when the user has no platform_admins row", async () => {
    state.user = { id: "u-1", email: "client@example.com" };
    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(state.queried.table).toBe("platform_admins");
    expect(state.queried.eq).toEqual(["user_id", "u-1"]);
  });

  it("returns the user and the service-role client for a platform admin", async () => {
    state.user = { id: "u-admin", email: "owner@example.com" };
    state.adminRow = { user_id: "u-admin" };
    const ctx = await requirePlatformAdmin();
    expect(ctx.userId).toBe("u-admin");
    expect(ctx.email).toBe("owner@example.com");
    expect(ctx.db).toBe(adminDb);
  });
});
