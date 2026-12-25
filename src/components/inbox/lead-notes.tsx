"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { placeNotes } from "@/lib/leads/notes";
import { onLeadChanged } from "@/lib/leads/transfer";
import { createClient } from "@/lib/supabase/client";
import type { Message } from "@/types";

const SHOWN = ["transfer", "given", "handover", "shared", "late"] as const;

interface LeadNote {
  id: string;
  at: string;
  /** "form": they filled in a lead form, its name is in `to`. */
  how: (typeof SHOWN)[number] | "form";
  to: string;
  by: string | null;
  reason: string | null;
}

/** The moments this lead went to someone else, placed among its messages. */
export function useLeadNotes(
  contactId: string | undefined,
  /** Loads again when it changes: someone else may have moved the lead. */
  assignedAgentId: string | null | undefined,
  messages: Message[],
  hasOlder: boolean,
) {
  const [loaded, setLoaded] = useState<{ contactId: string; notes: LeadNote[]; optedOut: boolean } | null>(null);

  const load = useCallback(async () => {
    if (!contactId) return;
    const supabase = createClient();
    const [{ data, error }, { data: contact }] = await Promise.all([
      supabase
        .from("lead_handlers")
        .select("id, started_at, how, user_name, given_by_name, reason")
        .eq("contact_id", contactId)
        .in("how", SHOWN)
        .order("started_at"),
      supabase.from("contacts").select("opted_out_at, form_leads(id, form_name, lead_at)").eq("id", contactId).maybeSingle(),
    ]);
    if (error) {
      console.error("[useLeadNotes] error:", error.message);
      return;
    }
    const given = (data ?? []).map((h) => ({
      id: h.id,
      at: h.started_at,
      how: h.how,
      to: h.user_name ?? "",
      by: h.given_by_name,
      reason: h.reason,
    }));
    const forms = (contact?.form_leads ?? []).map((lead) => ({
      id: lead.id, at: lead.lead_at, how: "form" as const, to: lead.form_name ?? "", by: null, reason: null,
    }));
    setLoaded({
      contactId,
      notes: [...given, ...forms].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)),
      optedOut: Boolean(contact?.opted_out_at),
    });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return onLeadChanged(() => void load());
    // STOP and START come as messages.
  }, [load, assignedAgentId, messages.length]);

  return useMemo(() => {
    const own = loaded && loaded.contactId === contactId ? loaded : null;
    return { ...placeNotes(own?.notes ?? [], messages, hasOlder), optedOut: own?.optedOut ?? false };
  }, [loaded, contactId, messages, hasOlder]);
}

/** Inside the chat, but never sent: the customer does not see it. */
export function LeadNoteBox({ note }: { note: LeadNote }) {
  const t = useTranslations("Team.note");
  const tLead = useTranslations("Team.lead");
  const locale = useLocale();
  const by = note.by || tLead("someone");
  const at = new Date(note.at).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  if (note.how === "form") {
    return <p className="py-1 text-center text-xs text-muted-foreground">{t("form", { form: note.to, at })}</p>;
  }
  return (
    <div className="flex justify-center py-1" data-testid="lead-note">
      <div className="max-w-[86%] rounded-xl border border-amber-500/40 bg-amber-50 px-3.5 py-2 text-center text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
        <p className="font-semibold">
          {note.how === "late"
            ? t("late", { to: note.to, minutes: Number(note.reason) || 0 })
            : note.how === "shared"
              ? t("shared", { to: note.to })
              : t("gave", { by, to: note.to })}
        </p>
        {note.reason && note.how !== "late" && <p className="mt-0.5">{note.reason}</p>}
        <p className="mt-0.5 opacity-70">
          {at}
          {" · "}
          {t("private")}
        </p>
      </div>
    </div>
  );
}
