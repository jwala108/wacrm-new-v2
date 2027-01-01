// In-memory stand-in for the service-role Supabase client used by the
// admin routes: a tiny PostgREST-style query builder over plain arrays
// plus a recorded `auth.admin` API. Only the methods the admin routes
// use are implemented.

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

export interface FakeAuthUser {
  id: string;
  email: string;
  last_sign_in_at?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}

export interface FakeAuthError {
  message: string;
  code?: string;
  status?: number;
}

export interface FakeDbOptions {
  tables?: Record<string, Row[]>;
  users?: FakeAuthUser[];
}

export function createFakeAdminDb(opts: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(opts.tables ?? {})) {
    tables[name] = rows.map((r) => ({ ...r }));
  }
  const users = new Map<string, FakeAuthUser>(
    (opts.users ?? []).map((u) => [u.id, { ...u }]),
  );

  const state = {
    /** Every auth.admin call, in order. */
    authCalls: [] as { method: string; args: unknown[] }[],
    /** Every insert / update, in order. */
    writes: [] as { table: string; op: "insert" | "update" | "delete"; values: Row }[],
    /** Next createUser fails with this error. */
    createUserError: null as FakeAuthError | null,
    /** createUser skips the handle_new_user trigger (account + profile). */
    skipSignupTrigger: false,
    /** createUser's trigger makes the account but no profile. */
    skipSignupProfile: false,
    /** Inserts into these tables fail. */
    failInsert: new Set<string>(),
    /** Updates on these tables fail. */
    failUpdate: new Set<string>(),
    /** Deletes on these tables fail. */
    failDelete: new Set<string>(),
    /** auth.admin methods that fail. */
    failAuth: new Set<string>(),
    nextId: 1,
  };

  function rowsOf(table: string): Row[] {
    tables[table] ??= [];
    return tables[table];
  }

  function newUuid(): string {
    const n = String(state.nextId++).padStart(12, "0");
    return `99999999-9999-4999-8999-${n}`;
  }

  function from(table: string) {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let values: Row | Row[] | null = null;
    let head = false;
    let count: "exact" | null = null;
    const filters: Filter[] = [];
    let orderBy: { col: string; ascending: boolean } | null = null;
    let limitN: number | null = null;
    let single: "maybe" | "one" | null = null;

    function run(): { data: unknown; error: unknown; count?: number | null } {
      if (op === "insert") {
        if (state.failInsert.has(table)) {
          return { data: null, error: { message: `insert ${table} failed` } };
        }
        const list = Array.isArray(values) ? values : [values as Row];
        for (const v of list) {
          rowsOf(table).push({ ...v });
          state.writes.push({ table, op: "insert", values: { ...v } });
        }
        return { data: null, error: null };
      }

      let rows = rowsOf(table).filter((r) => filters.every((f) => f(r)));

      if (op === "update") {
        if (state.failUpdate.has(table)) {
          return { data: null, error: { message: `update ${table} failed` } };
        }
        for (const r of rows) Object.assign(r, values);
        state.writes.push({ table, op: "update", values: { ...(values as Row) } });
        return { data: null, error: null };
      }

      if (op === "delete") {
        if (state.failDelete.has(table)) {
          return { data: null, error: { message: `delete ${table} failed` } };
        }
        const doomed = new Set(rows);
        tables[table] = rowsOf(table).filter((r) => !doomed.has(r));
        for (const r of rows) state.writes.push({ table, op: "delete", values: { ...r } });
        // profiles.account_id → accounts(id) ON DELETE CASCADE
        if (table === "accounts") {
          const ids = new Set(rows.map((r) => r.id));
          tables.profiles = rowsOf("profiles").filter((p) => !ids.has(p.account_id));
        }
        return { data: null, error: null };
      }

      if (orderBy) {
        const { col, ascending } = orderBy;
        rows = [...rows].sort((a, b) => {
          const av = a[col] as string | null;
          const bv = b[col] as string | null;
          if (av === bv) return 0;
          if (av === null || av === undefined) return 1;
          if (bv === null || bv === undefined) return -1;
          return (av < bv ? -1 : 1) * (ascending ? 1 : -1);
        });
      }
      if (limitN !== null) rows = rows.slice(0, limitN);
      if (head) return { data: null, error: null, count: rows.length };
      const data = rows.map((r) => ({ ...r }));
      if (single === "maybe") return { data: data[0] ?? null, error: null };
      if (single === "one") {
        return data.length === 1
          ? { data: data[0], error: null }
          : { data: null, error: { message: "not exactly one row" } };
      }
      return { data, error: null, count: count ? data.length : null };
    }

    const builder = {
      select(_cols?: string, o?: { count?: "exact"; head?: boolean }) {
        head = !!o?.head;
        count = o?.count ?? null;
        return builder;
      },
      insert(v: Row | Row[]) {
        op = "insert";
        values = v;
        return builder;
      },
      // Enough for a table that starts empty.
      upsert(v: Row) {
        return builder.insert(v);
      },
      update(v: Row) {
        op = "update";
        values = v;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      gte(col: string, val: string) {
        filters.push((r) => r[col] != null && (r[col] as string) >= val);
        return builder;
      },
      not(col: string, operator: string, val: unknown) {
        if (operator !== "is" || val !== null) {
          throw new Error(`fake db: unsupported not(${operator})`);
        }
        filters.push((r) => r[col] !== null && r[col] !== undefined);
        return builder;
      },
      order(col: string, o?: { ascending?: boolean }) {
        orderBy = { col, ascending: o?.ascending ?? true };
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      maybeSingle() {
        single = "maybe";
        return Promise.resolve(run());
      },
      single() {
        single = "one";
        return Promise.resolve(run());
      },
      then<T>(
        resolve: (v: ReturnType<typeof run>) => T,
        reject?: (e: unknown) => T,
      ) {
        try {
          return Promise.resolve(resolve(run()));
        } catch (e) {
          if (reject) return Promise.resolve(reject(e));
          throw e;
        }
      },
    };
    return builder;
  }

  function authFail(method: string) {
    return state.failAuth.has(method)
      ? { message: `${method} failed`, status: 500 }
      : null;
  }

  const admin = {
    async createUser(attrs: {
      email: string;
      password: string;
      email_confirm?: boolean;
      user_metadata?: Record<string, unknown>;
      app_metadata?: Record<string, unknown>;
    }) {
      state.authCalls.push({ method: "createUser", args: [attrs] });
      if (state.createUserError) {
        return { data: { user: null }, error: state.createUserError };
      }
      const id = newUuid();
      const user: FakeAuthUser = {
        id,
        email: attrs.email,
        last_sign_in_at: null,
        app_metadata: { ...(attrs.app_metadata ?? {}) },
        user_metadata: { ...(attrs.user_metadata ?? {}) },
      };
      users.set(id, user);
      if (!state.skipSignupTrigger) {
        const accountId = newUuid();
        const fullName = String(attrs.user_metadata?.full_name ?? "");
        rowsOf("accounts").push({
          id: accountId,
          name: fullName || attrs.email,
          owner_user_id: id,
          disabled_at: null,
          created_at: new Date().toISOString(),
        });
        if (!state.skipSignupProfile) rowsOf("profiles").push({
          user_id: id,
          full_name: fullName,
          email: attrs.email,
          account_id: accountId,
          account_role: "owner",
          created_at: new Date().toISOString(),
        });
      }
      return { data: { user }, error: null };
    },
    async getUserById(id: string) {
      state.authCalls.push({ method: "getUserById", args: [id] });
      const err = authFail("getUserById");
      if (err) return { data: { user: null }, error: err };
      const user = users.get(id);
      return user
        ? { data: { user: { ...user } }, error: null }
        : { data: { user: null }, error: { message: "User not found", status: 404 } };
    },
    async updateUserById(id: string, attrs: Record<string, unknown>) {
      state.authCalls.push({ method: "updateUserById", args: [id, attrs] });
      const err = authFail("updateUserById");
      if (err) return { data: { user: null }, error: err };
      const user = users.get(id);
      if (!user) return { data: { user: null }, error: { message: "User not found" } };
      if (attrs.app_metadata) {
        user.app_metadata = { ...(user.app_metadata ?? {}), ...(attrs.app_metadata as Row) };
      }
      return { data: { user: { ...user } }, error: null };
    },
    async deleteUser(id: string) {
      state.authCalls.push({ method: "deleteUser", args: [id] });
      // accounts.owner_user_id → auth.users(id) ON DELETE RESTRICT
      if (rowsOf("accounts").some((a) => a.owner_user_id === id)) {
        return {
          data: null,
          error: { message: 'update or delete on table "users" violates foreign key constraint', status: 500 },
        };
      }
      users.delete(id);
      return { data: null, error: null };
    },
    async generateLink(attrs: { type: string; email: string }) {
      state.authCalls.push({ method: "generateLink", args: [attrs] });
      const err = authFail("generateLink");
      if (err) return { data: { properties: null, user: null }, error: err };
      return {
        data: {
          properties: {
            hashed_token: "hashed-token-123",
            action_link: "https://supabase.example/verify?token=secret",
          },
          user: null,
        },
        error: null,
      };
    },
  };

  /** Answers of the SQL functions, by name. */
  const rpcs: Record<string, (args: Row) => unknown> = {
    // Every account of the fake belongs to the caller's agency.
    agency_access: (a) => (rowsOf("accounts").some((r) => r.id === a.p_account) ? "owner" : null),
    agency_plan: () => ({ limit: null, clients: 0, overdue: false, mayAdd: true }),
    add_client: (a) => {
      const row = rowsOf("accounts").find((r) => r.id === a.p_account);
      if (row) row.agency_id = a.p_agency;
      return !!row;
    },
  };
  const rpc = async (name: string, args: Row) => ({ data: rpcs[name]?.(args) ?? null, error: null });

  const client = { from, rpc, auth: { admin } };

  return {
    client,
    tables,
    users,
    rpcs,
    state,
    authMethods: () => state.authCalls.map((c) => c.method),
  };
}

export type FakeAdminDb = ReturnType<typeof createFakeAdminDb>;
