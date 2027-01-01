"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";

const AGAIN_MS = 5 * 60_000;

/** How many of my open tasks are late or for today. */
export function useDueTasks(): number {
  const { user } = useAuth();
  const userId = user?.id;
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const db = createClient();
    const load = async () => {
      const { count, error } = await db
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .eq("assigned_to", userId)
        .is("completed_at", null)
        .lte("due_at", new Date(new Date().setHours(23, 59, 59, 999)).toISOString());
      if (!error) setCount(count ?? 0);
    };
    void load();
    const again = window.setInterval(() => void load(), AGAIN_MS);
    const channel = db
      .channel(`due-tasks:${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, () => void load())
      .subscribe();
    return () => {
      window.clearInterval(again);
      void db.removeChannel(channel);
    };
  }, [userId]);

  return count;
}
