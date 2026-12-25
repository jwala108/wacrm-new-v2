"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { createClient } from "@/lib/supabase/client";

/** The chats this member keeps on top. null until the first answer. */
export function useChatPins(resyncToken: number) {
  const [pins, setPins] = useState<ReadonlySet<string> | null>(null);
  // A list that was on its way when a pin changed is out of date.
  const changes = useRef(0);

  useEffect(() => {
    const seen = changes.current;
    void createClient()
      .from("chat_pins")
      .select("conversation_id")
      .then(({ data, error }) => {
        if (error) console.error("Failed to load the pinned chats:", error.message);
        if (seen !== changes.current) return;
        setPins((prev) => (error ? (prev ?? new Set()) : new Set(data.map((p) => p.conversation_id as string))));
      });
  }, [resyncToken]);

  /** False when it could not be saved; the list is then as before. */
  const setPinned = useCallback(async (id: string, pinned: boolean) => {
    changes.current++;
    const apply = (on: boolean) =>
      setPins((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    apply(pinned);
    const table = createClient().from("chat_pins");
    const { error } = pinned
      ? await table.upsert({ conversation_id: id }, { onConflict: "user_id,conversation_id", ignoreDuplicates: true })
      : await table.delete().eq("conversation_id", id);
    if (error) {
      console.error("Failed to save the pin:", error.message);
      apply(!pinned);
    }
    return !error;
  }, []);

  return { pins, setPinned };
}
