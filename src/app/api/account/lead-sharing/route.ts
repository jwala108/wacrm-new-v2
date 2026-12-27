// PUT /api/account/lead-sharing { enabled, rules } — admin+. Reading goes
// straight to the table; writing goes here, because the timer trusts
// what is in it.

import { NextResponse } from "next/server";

import { logTeam } from "@/lib/account/log-team";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import { parseLeadRules } from "@/lib/leads/sharing";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const t = getT("Api");

export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const limit = await checkRateLimit(`admin:leadSharing:${userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { data: members, error: membersError } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("account_id", accountId)
      .neq("account_role", "viewer");
    if (membersError) throw membersError;

    const body = (await request.json().catch(() => null)) as {
      enabled?: unknown;
      rules?: unknown;
    } | null;
    const rules = parseLeadRules(body?.rules, (members ?? []).map((m) => m.user_id as string));
    if (!rules || typeof body?.enabled !== "boolean") {
      return NextResponse.json({ error: t("account.leadSharing.invalid") }, { status: 400 });
    }

    const { error } = await supabaseAdmin()
      .from("lead_sharing")
      .upsert({
        account_id: accountId,
        enabled: body.enabled,
        rules,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      });
    if (error) throw error;
    await logTeam(accountId, userId, "Leads", "rules", { on: body.enabled });
    return NextResponse.json({ enabled: body.enabled, rules });
  } catch (err) {
    return toErrorResponse(err);
  }
}
