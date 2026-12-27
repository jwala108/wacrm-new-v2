"use client";

import { Paperclip } from "lucide-react";
import type { SimEntry } from "@/lib/flows/simulate";

/** A message of the flow the way WhatsApp shows it. */
export function ChatBubble({
  message,
  onPick,
}: {
  message: Extract<SimEntry, { kind: "bot" }>;
  /** Makes the options tappable. */
  onPick?: (option: { id: string; title: string }) => void;
}) {
  return (
    <div className="w-full max-w-[280px] overflow-hidden rounded-xl rounded-tl-sm bg-card text-sm text-foreground shadow-sm ring-1 ring-border">
      <div className="space-y-1 px-3 py-2">
        {message.media !== undefined && (
          <p className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-3 text-xs text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{message.media}</span>
          </p>
        )}
        {message.header && <p className="font-semibold break-words">{message.header}</p>}
        {message.text && <p className="break-words whitespace-pre-wrap">{message.text}</p>}
        {message.footer && <p className="text-[11px] break-words text-muted-foreground">{message.footer}</p>}
      </div>
      {message.options?.map((o) => (
        <button
          key={o.id}
          type="button"
          disabled={!onPick}
          onClick={() => onPick?.(o)}
          className="block w-full border-t border-border px-3 py-2 text-center font-medium break-words text-primary enabled:hover:bg-muted"
        >
          {o.title || "…"}
          {o.description && (
            <span className="block text-xs font-normal text-muted-foreground">{o.description}</span>
          )}
        </button>
      ))}
    </div>
  );
}
