"use client";

import { Zap } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { interactivePayloadPreviewText } from "@/lib/whatsapp/interactive";
import type { QuickReply } from "@/types";

const preview = (qr: QuickReply) =>
  (qr.kind === "interactive" && qr.interactive_payload ? interactivePayloadPreviewText(qr.interactive_payload) : qr.content_text) ?? "";

/** What was typed after "/", or null while nobody is looking for a quick reply. */
export function slashQuery(text: string): string | null {
  return /^\/[^/\n]*$/.test(text) ? text.slice(1).trim().toLowerCase() : null;
}

/** Names that start with the words come first. */
export function matchQuickReplies(items: QuickReply[], query: string): QuickReply[] {
  const rank = (qr: QuickReply) => {
    const title = qr.title.toLowerCase();
    return title.startsWith(query) ? 0 : title.includes(query) ? 1 : preview(qr).toLowerCase().includes(query) ? 2 : 3;
  };
  return items.filter((qr) => rank(qr) < 3).sort((a, b) => rank(a) - rank(b));
}

/** The quick replies above the message box, after "/". */
export function QuickReplyList({ items, at, onHover, onPick }: {
  items: QuickReply[];
  at: number;
  onHover: (index: number) => void;
  onPick: (qr: QuickReply) => void;
}) {
  const t = useTranslations("Inbox.composer");
  return (
    <div role="listbox" id="quick-reply-list" aria-label={t("quickReplies")} className="mb-2 max-h-64 overflow-y-auto rounded-2xl bg-bubble-in p-1.5 shadow-md ring-1 ring-foreground/10">
      {items.map((qr, i) => (
        <button
          key={qr.id}
          id={`quick-reply-${i}`}
          type="button"
          role="option"
          aria-selected={i === at}
          ref={(el) => {
            if (i === at) el?.scrollIntoView({ block: "nearest" });
          }}
          onMouseMove={() => onHover(i)}
          // The message box keeps the focus.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(qr)}
          className={cn("flex w-full items-baseline gap-2 rounded-xl px-3 py-2 text-left text-sm", i === at && "bg-muted")}
        >
          <span className="max-w-[45%] shrink-0 truncate font-medium text-foreground">{qr.title}</span>
          {qr.kind === "interactive" && <Zap aria-hidden className="size-3.5 shrink-0 self-center text-primary" />}
          <span className="truncate text-muted-foreground">{preview(qr)}</span>
        </button>
      ))}
    </div>
  );
}
