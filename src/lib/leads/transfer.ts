import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type { OfficeTiming } from "@/lib/drip/types";
import { RECOMMENDED, type LeadRules } from "./sharing";

/** One line of lead_history() (migration 093), newest first. */
export interface LeadHandler {
  id: string;
  /** Not there for the AI. */
  userId?: string | null;
  name?: string | null;
  from: string;
  /** Null: has the lead now. */
  to: string | null;
  how: "existing" | "taken" | "given" | "transfer" | "shared" | "late" | "handover" | "ai";
  by?: string | null;
  /** For "late": how many minutes nobody replied. */
  reason?: string | null;
  messages: number;
  calls: number;
}

export interface WaitingTransfer {
  id: string;
  asked_by: string | null;
  to_user: string;
  reason: string | null;
  needs: "accept" | "admin";
}

const CHANGED = "wacrm:lead-changed";

/** Tells the other parts of the screen that a lead went to someone else. */
export function leadChanged(): void {
  window.dispatchEvent(new Event(CHANGED));
}

export function onLeadChanged(run: () => void): () => void {
  window.addEventListener(CHANGED, run);
  return () => window.removeEventListener(CHANGED, run);
}

/** The account's rules over the recommended ones, as the database reads them. */
export async function loadLeadRules(
  db: SupabaseClient,
  accountId: string,
): Promise<{ enabled: boolean; saved: boolean; rules: LeadRules }> {
  const [{ data, error }, account] = await Promise.all([
    db.from("lead_sharing").select("enabled, rules").eq("account_id", accountId).maybeSingle(),
    db.from("accounts").select("office_hours").eq("id", accountId).maybeSingle(),
  ]);
  if (error || account.error) throw error ?? account.error;
  const office = account.data?.office_hours as OfficeTiming | null | undefined;
  return {
    enabled: data?.enabled ?? false,
    saved: !!data || !!office,
    rules: {
      ...RECOMMENDED,
      ...(data?.rules as Partial<LeadRules> | undefined),
      ...(office && { days: office.days, from: office.from, till: office.to, tz: office.tz }),
    },
  };
}

/** Which message to show when a transfer is refused. */
export function transferErrorKey(
  error: Pick<PostgrestError, "code" | "message">,
): "notYours" | "noReason" | "cannotTake" | "gone" | "failed" {
  if (error.code === "42501") return "notYours";
  if (error.code === "P0002") return "gone";
  if (error.code === "22023" && error.message.includes("reason")) return "noReason";
  if (error.code === "22023" && error.message.includes("cannot take")) return "cannotTake";
  return "failed";
}

/** The two largest parts of a stretch of time, at least one minute. */
export function spanParts(fromIso: string, toIso: string): { days: number; hours: number; minutes: number } {
  const total = Math.max(1, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  // Next to days, minutes say nothing.
  return { days, hours, minutes: days > 0 ? 0 : total % 60 };
}
