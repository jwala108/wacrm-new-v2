import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "077_admin_panel.sql"), "utf8");

const tables = ["platform_admins", "account_meta_app_secrets", "admin_access_log"];

function functionBody(functionName: string): string {
  const header = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(?:public\\.)?${functionName}\\s*\\(`, "i");
  const start = sql.search(header);
  if (start < 0) throw new Error(`${functionName} is not defined in 077`);
  const bodyStart = sql.indexOf("$$", start);
  const bodyEnd = sql.indexOf("$$", bodyStart + 2);
  return sql.slice(bodyStart + 2, bodyEnd);
}

describe("077_admin_panel migration", () => {
  it.each(tables)("creates %s idempotently", (table) => {
    expect(sql).toMatch(new RegExp(`create\\s+table\\s+if\\s+not\\s+exists\\s+(?:public\\.)?${table}\\b`, "i"));
  });

  it("adds accounts.disabled_at", () => {
    expect(sql).toMatch(/alter\s+table\s+(?:public\.)?accounts\s+add\s+column\s+if\s+not\s+exists\s+disabled_at\b/i);
  });

  it("adds whatsapp_config.meta_app_id", () => {
    expect(sql).toMatch(/alter\s+table\s+(?:public\.)?whatsapp_config\s+add\s+column\s+if\s+not\s+exists\s+meta_app_id\b/i);
  });

  it("is_account_member refuses disabled accounts", () => {
    expect(functionBody("is_account_member")).toMatch(
      /disabled_at\s+is\s+null|not\s+exists[\s\S]*disabled_at\s+is\s+not\s+null/i,
    );
  });

  it.each(tables)("enables row level security on %s", (table) => {
    expect(sql).toMatch(new RegExp(`alter\\s+table\\s+(?:public\\.)?${table}\\s+enable\\s+row\\s+level\\s+security`, "i"));
  });

  it("account_meta_app_secrets has no client policy", () => {
    expect(sql).not.toMatch(/create\s+policy\s+\w+\s+on\s+(?:public\.)?account_meta_app_secrets\b/i);
  });

  it.each(tables)("revokes writes on %s from anon and authenticated", (table) => {
    expect(sql).toMatch(
      new RegExp(
        `revoke\\s+insert\\s*,\\s*update\\s*,\\s*delete\\s+on\\s+(?:table\\s+)?(?:public\\.)?${table}\\s+from\\s+anon\\s*,\\s*authenticated`,
        "i",
      ),
    );
  });

  it("stops signed-in account admins from changing accounts.disabled_at", () => {
    const body = functionBody("enforce_account_identity_columns");
    expect(body).toMatch(/new\.disabled_at\s+is\s+distinct\s+from\s+old\.disabled_at/i);
    expect(body).toMatch(/current_user\s*=\s*'authenticated'/i);
    expect(body).toMatch(/new\.owner_user_id\s+is\s+distinct\s+from\s+old\.owner_user_id/i);
    expect(sql).toMatch(
      /create\s+trigger\s+enforce_account_identity_columns\s+before\s+update\s+on\s+(?:public\.)?accounts\s+for\s+each\s+row\s+execute\s+function\s+(?:public\.)?enforce_account_identity_columns\(\)/i,
    );
  });

  it("lets signed-in users check whether their account is blocked", () => {
    expect(sql).toMatch(/grant\s+execute\s+on\s+function\s+public\.current_account_blocked\(\)\s+to\s+authenticated/i);
  });
});
