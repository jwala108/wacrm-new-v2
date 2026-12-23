"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { InboxRows } from "@/lib/inbox/row-status";
import { createClient } from "@/lib/supabase/client";

// needs_you, follow-ups, drips and tasks decide the next step.
const TABLES = ["needs_you", "follow_ups", "drip_enrollments", "tasks"];
const SETTLE_MS = 800;

/**
 * Status, source and next step for every chat in the list. One call for all
 * of them: call `refresh` as often as you like, it waits for a quiet moment.
 */
export function useInboxRows(resyncToken: number) {
  // null until the first answer.
  const [rows, setRows] = useState<InboxRows | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const { data, error } = await createClient().rpc("inbox_rows");
    if (mine !== latest.current) return;
    if (error) console.error("Failed to load the inbox status:", error.message);
    // The list still works without: rows fall back to the chat's own columns.
    setRows((prev) => (error ? (prev ?? {}) : (data as InboxRows)));
    setNow(Date.now());
  }, []);

  const refresh = useCallback(() => {
    // Not pushed back by each new event, or a busy inbox would never load.
    timer.current ??= window.setTimeout(() => {
      timer.current = undefined;
      void load();
    }, SETTLE_MS);
  }, [load]);

  useEffect(() => {
    void load();
  }, [load, resyncToken]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel(`inbox-rows:${crypto.randomUUID()}`);
    for (const table of TABLES) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, refresh);
    }
    channel.subscribe();
    // Things also become late by themselves.
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(id);
      window.clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [load, refresh]);

  return { rows, now, refresh };
}
