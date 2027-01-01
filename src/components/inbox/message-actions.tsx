"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CornerUpLeft, Copy, SmilePlus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { shouldOpenTouchToolbar } from "@/lib/inbox/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Message } from "@/types";
import { useTranslations } from "next-intl";

// WhatsApp's own quick-reaction bar starts with these six. Picking the same
// set keeps the affordance familiar without pulling in a 300KB emoji library.
const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

interface MessageActionsProps {
  message: Message;
  /** Left out where the channel has no such thing. */
  onReply?: () => void;
  onReact?: (emoji: string) => void;
  children: ReactNode;
}

/**
 * Hover/long-press toolbar wrapper around a `<MessageBubble>`. The bubble
 * itself stays a pure presenter — this component owns the action surface so
 * the bubble's render path is unaffected when the toolbar isn't visible.
 */
export function MessageActions({
  message,
  onReply,
  onReact,
  children,
}: MessageActionsProps) {
  const t = useTranslations("Inbox.actions");

  // Touch devices have no hover. Long-press fires `contextmenu`; we capture
  // it, suppress the native menu, and pin the toolbar open until the user
  // interacts elsewhere.
  const [touchOpen, setTouchOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const lastPointerType = useRef<string | null>(null);

  // Press and hold by a timer, because iPhones send no contextmenu event.
  const rowRef = useRef<HTMLDivElement>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const endHold = () => window.clearTimeout(holdTimer.current);
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);
  useEffect(() => {
    if (!touchOpen) return;
    const close = (e: PointerEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) setTouchOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [touchOpen]);

  const isAgent =
    message.sender_type === "agent" || message.sender_type === "bot";

  const handleContextMenu = (e: React.MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const openToolbar = shouldOpenTouchToolbar({
      pointerType: lastPointerType.current,
      coarsePointer: window.matchMedia("(hover: none) and (pointer: coarse)").matches,
      onLink: Boolean(target?.closest("a[href]")),
    });
    if (!openToolbar) return;
    e.preventDefault();
    setTouchOpen(true);
  };

  const handleCopy = async () => {
    const text = message.content_text ?? "";
    if (!text) {
      toast.error(t("nothingToCopy"));
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
    setTouchOpen(false);
  };

  const handlePickEmoji = (emoji: string) => {
    onReact?.(emoji);
    setPickerOpen(false);
    setTouchOpen(false);
  };

  const handleReply = () => {
    onReply?.();
    setTouchOpen(false);
  };

  // Row alignment lives here (not in MessageBubble) so the `group/actions`
  // hover region matches the bubble's content width — hovering empty space
  // in the row no longer reveals the toolbar.
  return (
    <div
      ref={rowRef}
      className={cn(
        "flex w-full pointer-coarse:select-none",
        isAgent ? "justify-end" : "justify-start",
      )}
      onPointerDown={(e) => {
        lastPointerType.current = e.pointerType;
      }}
      onContextMenu={handleContextMenu}
      onTouchStart={(e) => {
        endHold();
        if (e.target instanceof Element && e.target.closest("a, button, video, audio")) return;
        holdTimer.current = window.setTimeout(() => setTouchOpen(true), 500);
      }}
      onTouchMove={endHold}
      onTouchEnd={endHold}
      onTouchCancel={endHold}
      onDoubleClick={(e) => {
        if (!onReply || (e.target instanceof Element && e.target.closest("a, button, video, audio"))) return;
        // The double click also selected a word.
        window.getSelection()?.removeAllRanges();
        onReply();
      }}
      onBlur={() => setTouchOpen(false)}
    >
      {/* `min-w-0` lets this flex child actually respect the 75% cap.
       *  Default `min-width: auto` lets content (a long quote preview,
       *  an unbroken URL) push past the cap and shove the row past
       *  100%, which used to bleed across into the lead panel
       *  area. See issue #165. */}
      <div className="group/actions relative min-w-0 max-w-[85%] sm:max-w-[70%]">
        {children}
      <div
        data-touch-open={touchOpen || pickerOpen ? "true" : undefined}
        className={cn(
          // Beside the bubble, where it covers no words; above it on a phone.
          "absolute -top-11 z-10 flex h-11 sm:h-8 items-center rounded-full bg-bubble-in px-0.5 shadow-sm transition-opacity sm:top-0",
          "opacity-0 group-hover/actions:opacity-100 group-focus-within/actions:opacity-100",
          "data-[touch-open=true]:opacity-100",
          isAgent ? "right-0 sm:right-full sm:mr-1.5" : "left-0 sm:left-full sm:ml-1.5",
        )}
      >
        {onReact && <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            className="flex size-10 items-center sm:size-7 justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("react")}
          >
            <SmilePlus className="size-4" />
          </PopoverTrigger>
          <PopoverContent
            className="flex w-auto flex-row gap-1 p-1.5"
            sideOffset={6}
          >
            {QUICK_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => handlePickEmoji(e)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-transform hover:scale-125 hover:bg-muted"
                aria-label={t("reactWith", { emoji: e })}
              >
                {e}
              </button>
            ))}
          </PopoverContent>
        </Popover>}
        {onReply && <button
          type="button"
          onClick={handleReply}
          className="flex size-10 items-center sm:size-7 justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t("reply")}
        >
          <CornerUpLeft className="size-4" />
        </button>}
        <button
          type="button"
          onClick={handleCopy}
          className="flex size-10 items-center sm:size-7 justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t("copyText")}
        >
          <Copy className="size-4" />
        </button>
      </div>
      </div>
    </div>
  );
}
