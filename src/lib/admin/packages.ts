import type { SupabaseClient } from "@supabase/supabase-js";

import type { SetupInput } from "@/lib/features/setup";

export interface Package extends SetupInput {
  id: string;
  name: string;
}

export async function agencyPackages(db: SupabaseClient, agencyId: string): Promise<Package[]> {
  const { data, error } = await db
    .from("agency_packages").select("id, name, features, hidden, labels").eq("agency_id", agencyId).order("created_at").order("name");
  if (error) throw error;
  return data as Package[];
}

/** Gives a client what the package holds. Names only when the client has none: they are the client's own. */
export async function applyPackage(db: SupabaseClient, actor: string, accountId: string, pkg: Package): Promise<void> {
  const { error } = await db.rpc("set_account_features", {
    p_actor: actor, p_account: accountId, p_features: pkg.features, p_hidden: pkg.hidden,
  });
  if (error) throw error;
  const { data, error: linked } = await db
    .from("accounts").update({ package_id: pkg.id }).eq("id", accountId).select("labels").single();
  if (linked) throw linked;
  if (Object.keys(pkg.labels).length && !Object.keys(data.labels ?? {}).length) {
    const { error: named } = await db.from("accounts").update({ labels: pkg.labels }).eq("id", accountId);
    if (named) throw named;
  }
}

export type Use = Record<string, { on?: number; people?: number }>;

/** What runs now in these accounts together, for the warning before a feature is switched off. */
export async function addUse(db: SupabaseClient, accountIds: string[]): Promise<Use> {
  const sum: Use = {};
  for (const { data, error } of await Promise.all(accountIds.map((id) => db.rpc("feature_use", { p_account: id })))) {
    if (error) throw error;
    for (const [feature, now] of Object.entries(data as Use)) {
      sum[feature] = { on: (sum[feature]?.on ?? 0) + (now.on ?? 0), people: (sum[feature]?.people ?? 0) + (now.people ?? 0) };
    }
  }
  return sum;
}
