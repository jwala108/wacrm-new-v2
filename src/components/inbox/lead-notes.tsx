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
  how: (typeof SHOWN)[number];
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
  const [loaded, setLoaded] = useState<{ contactId: string; notes: LeadNote[] } | null>(null);

  const load = useCallback(async () => {
    if (!contactId) return;
    const { data, error } = await createClient()
      .from("lead_handlers")
      .select("id, started_at, how, user_name, given_by_name, reason")
      .eq("contact_id", contactId)
      .in("how", SHOWN)
      .order("started_at");
    if (error) {
      console.error("[useLeadNotes] error:", error.message);
      return;
    }
    setLoaded({
      contactId,
      notes: (data ?? []).map((h) => ({
        id: h.id,
        at: h.started_at,
        how: h.how,
        to: h.user_name ?? "",
        by: h.given_by_name,
        reason: h.reason,
      })),
    });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return onLeadChanged(() => void load());
  }, [load, assignedAgentId]);

  return useMemo(
    () => placeNotes(loaded && loaded.contactId === contactId ? loaded.notes : [], messages, hasOlder),
    [loaded, contactId, messages, hasOlder],
  );
}

/** Inside the chat, but never sent: the customer does not see it. */
export function LeadNoteBox({ note }: { note: LeadNote }) {
  const t = useTranslations("Team.note");
  const tLead = useTranslations("Team.lead");
  const locale = useLocale();
  const by = note.by || tLead("someone");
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
          {new Date(note.at).toLocaleString(locale, {
            day: "numeric",
            month: "short",
            hour: "numeric",
            minute: "2-digit",
          })}
          {" · "}
          {t("private")}
        </p>
      </div>
    </div>
  );
}
