import { supabaseAdmin } from "@/lib/flows/admin-client";

/** A line in Team members → Activity, for what the database does not see. */
export async function logTeam(
  accountId: string,
  /** Null: the CRM did it by itself. */
  actorId: string | null,
  kind: "Team" | "Access" | "Leads" | "Data",
  action: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await supabaseAdmin().rpc("log_team", {
    p_account_id: accountId,
    p_actor: actorId,
    p_kind: kind,
    p_action: action,
    p_detail: detail,
  });
  if (error) console.error("[logTeam] error:", action, error.message);
}
