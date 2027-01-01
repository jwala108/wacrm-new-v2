"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { MessageReaction } from "@/types";
import { groupReactions } from "@/lib/inbox/business-reaction";

interface MessageReactionsProps {
  reactions: MessageReaction[];
  /** Toggle the agent's reaction. If the agent already has this emoji →
   *  caller should send empty to remove; otherwise swap/add. */
  onToggle: (emoji: string) => void;
}

export function MessageReactions({
  reactions,
  onToggle,
}: MessageReactionsProps) {
  const groups = useMemo(() => groupReactions(reactions), [reactions]);

  if (groups.length === 0) return null;

  return (
    <div className="relative z-1 -mt-1.5 mb-0.5 flex flex-wrap gap-1 px-2">
      {groups.map((g) => (
        <button
          key={g.emoji}
          type="button"
          onClick={() => onToggle(g.emoji)}
          aria-pressed={g.byBusiness}
          className={cn(
            "tap inline-flex min-h-6 items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs leading-none transition-colors",
            g.byBusiness
              ? "border-primary/50 bg-bubble-in text-primary hover:bg-muted"
              : "border-border bg-bubble-in text-foreground hover:bg-muted",
          )}
        >
          <span className="text-sm leading-none">{g.emoji}</span>
          {g.count > 1 && <span>{g.count}</span>}
        </button>
      ))}
    </div>
  );
}
