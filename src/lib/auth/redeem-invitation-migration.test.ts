import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = join(process.cwd(), "supabase", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

const tablesWithoutDomainData = new Set([
  "profiles",
  "account_invitations",
  "member_presence",
  "pending_message_statuses",
  // 071: starter rows seeded into EVERY new account by a trigger, so they
  // must not count as data or nobody could ever redeem an invitation.
  "lead_stages",
  // 071: only meaningful next to a whatsapp_config row, and a log row can
  // only exist for a contact — both already guarded above.
  "meta_capi_config",
  "capi_events_log",
  // 072: a history row only exists for a contact, already guarded.
  "lead_stage_history",
  // 093: about leads, calls and members, so there is a contact or a second
  // member next to it; the rules alone are settings.
  "team_activity",
  "lead_handlers",
  "lead_transfers",
  "contact_calls",
  "lead_sharing",
  "lead_queue",
  "lead_watch",
  // 095: a score belongs to a contact, already guarded; the rules are settings.
  "lead_scores",
  "lead_score_settings",
  // 073: saved filters are preferences, not business data.
  "contact_views",
  // 077: only meaningful next to a whatsapp_config row, already guarded.
  "account_meta_app_secrets",
  // 181: who in the agency works with this client, and who has it open.
  "agency_member_accounts",
  "agency_visits",
  // 077: platform-admin audit trail, not the client's business data.
  "admin_access_log",
  // 078: a question belongs to a knowledge section and a suggestion to a
  // contact, both already guarded.
  "ai_knowledge_questions",
  "ai_stage_suggestions",
  // 078: only meaningful next to an ai_configs row, already guarded.
  "ai_stage_rules",
  // 082: a task belongs to a contact, already guarded.
  "tasks",
  // 085: a queue; a row only exists for an automation, already guarded.
  "automation_events",
  // 089: these belong to a contact, already guarded.
  "drip_enrollments",
  "drip_sends",
  "follow_ups",
  "needs_you",
  // 089: names one of the account's templates, already guarded.
  "follow_up_settings",
  // 182: what the agency decided, and who sees what.
  "account_features",
  "hidden_parts",
  // 100 to 102: only meaningful next to a whatsapp_config row, already
  // guarded; the rules are settings.
  "ad_settings",
  "whatsapp_qr_codes",
  "ad_audiences",
  "ad_rules",
  // 103: Pages need a whatsapp_config row, form leads a contact.
  "meta_pages",
  "form_leads",
  // 192: costs only exist next to a whatsapp_config row, already guarded; a
  // limit is a setting.
  "whatsapp_charges",
  "whatsapp_meta_costs",
  "spend_limits",
  // 193: numbers and settings are set by an admin, a yes and a call belong to a
  // contact, already guarded. The balance is guarded by a line that 193 adds
  // in place (checked in supabase/ci/calling-checks.sql).
  "call_wallets",
  "call_numbers",
  "call_settings",
  "call_consents",
  "ai_calls",
  // 196: guarded by a line that 196 adds in place (checked in
  // supabase/ci/first-reply-checks.sql); a send belongs to a contact.
  "first_replies",
  "first_reply_sends",
  // 199: only meaningful next to an ai_configs row, already guarded.
  "exam_settings",
  "exam_questions",
  "exam_runs",
  // 201: made by an admin of a set-up account; what it cost is in ai_usage_log.
  "lab_customers",
  "lab_runs",
  // 200: guarded by lines that 200 adds in place, with the calls and AI use
  // that are not on a bill yet (checked in supabase/ci/exam-checks.sql).
  "ai_bills",
  // 202: items and orders are guarded by lines that 202 adds in place (checked
  // in supabase/ci/store-checks.sql); steps are starter rows, the rest belongs
  // to an order.
  "store_settings",
  "store_steps",
  "store_items",
  "store_orders",
  "store_bills",
  "store_payments",
  "store_refunds",
  "store_files",
  "store_sends",
  // 105: made by an admin of a set-up account.
  "landing_pages",
  // 106 and 107: the event list is starter rows, the Google connection a
  // setting; an ad click belongs to a contact, a link click to that setting.
  "ad_events",
  "ad_clicks",
  // 134: an extra number belongs to a contact, already guarded.
  "contact_phones",
  "google_ads_config",
  "link_clicks",
  // 130 to 132: settings of a connected page, its imports and answers, and
  // what joining two contacts moved.
  "meta_forms",
  "form_imports",
  "comment_rules",
  "comment_answers",
  "contact_joins",
  // 120: an address, claimed by an admin.
  "landing_domains",
]);

function accountScopedTables(): Set<string> {
  const tables = new Set<string>();
  const accountForeignKey = /\baccount_id\s+uuid\b[^,;]*references\s+(?:public\.)?accounts\s*\(\s*id\s*\)/i;
  const tableName = /(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table)\s+(?:public\.)?(\w+)/i;
  for (const { sql } of migrations) {
    for (const statement of sql.split(";")) {
      if (!accountForeignKey.test(statement)) continue;
      const match = statement.match(tableName);
      if (match) tables.add(match[1].toLowerCase());
    }
  }
  return tables;
}

function latestFunctionBody(functionName: string): string {
  const header = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${functionName}\\s*\\(`, "i");
  const latest = migrations.filter(({ sql }) => header.test(sql)).at(-1);
  if (!latest) throw new Error(`${functionName} is not defined in any migration`);
  const start = latest.sql.search(header);
  const bodyStart = latest.sql.indexOf("$$", start);
  const bodyEnd = latest.sql.indexOf("$$", bodyStart + 2);
  return latest.sql.slice(bodyStart + 2, bodyEnd);
}

describe("redeem_invitation migration", () => {
  const body = latestFunctionBody("redeem_invitation");

  it("finds the account-scoped tables it is meant to guard", () => {
    const tables = accountScopedTables();
    expect(tables).toContain("contacts");
    expect(tables).toContain("api_keys");
    expect(tables).toContain("quick_replies");
  });

  it("checks every account-scoped table for data before deleting the old account", () => {
    const missing = [...accountScopedTables()]
      .filter((table) => !tablesWithoutDomainData.has(table))
      .filter((table) => !new RegExp(`from\\s+${table}\\s+where\\s+account_id\\s*=\\s*v_old_account_id`, "i").test(body));
    expect(missing).toEqual([]);
  });

  it("refuses when the old account has other members", () => {
    expect(body).toMatch(/from\s+profiles\s+where\s+account_id\s*=\s*v_old_account_id\s+and\s+user_id\s*<>\s*v_caller_id/i);
  });
});

describe("member RPC migrations", () => {
  it.each(["set_member_role", "remove_account_member", "transfer_account_ownership"])(
    "%s locks the caller and target profiles in user_id order",
    (functionName) => {
      expect(latestFunctionBody(functionName)).toMatch(
        /from\s+profiles\s+where\s+user_id\s+in\s*\(\s*auth\.uid\(\),\s*p_\w+\s*\)\s+order\s+by\s+user_id\s+for\s+update/i,
      );
    },
  );
});
