"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Ellipsis, ExternalLink, Eye, EyeOff, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ask } from "@/components/settings/meta-pages/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Message } from "@/types";

/** What the team can do with a comment under a post. */
export function CommentMenu({ message, onChanged }: { message: Message; onChanged: (updates: Partial<Message>) => void }) {
  const t = useTranslations("Inbox.commentMenu");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (message.about?.kind !== "comment") return null;
  const { hidden, post_url } = message.about;
  const ours = message.sender_type !== "customer";

  async function act(action: "hide" | "show" | "delete") {
    setBusy(true);
    const { ok, answer } = await ask("/api/channels/comments", "POST", { message_id: message.id, action });
    setBusy(false);
    if (!ok) {
      toast.error(t("failed"), { description: answer.message });
      return;
    }
    setAsking(false);
    onChanged({ about: answer.about });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("options")}
          disabled={busy}
          className="-my-1 inline-flex size-6 items-center justify-center rounded-md hover:bg-foreground/10"
        >
          <Ellipsis className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52 border-border bg-popover">
          {post_url && (
            <DropdownMenuItem onClick={() => window.open(post_url, "_blank", "noopener,noreferrer")}>
              <ExternalLink />
              {t("openPost")}
            </DropdownMenuItem>
          )}
          {/* Meta hides only what others wrote. */}
          {!ours && (
            <DropdownMenuItem onClick={() => void act(hidden ? "show" : "hide")}>
              {hidden ? <Eye /> : <EyeOff />}
              {t(hidden ? "show" : "hide")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onClick={() => setAsking(true)}>
            <Trash2 />
            {t("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("askTitle")}</DialogTitle>
            <DialogDescription>
              {t("askText", { comment: (message.content_text ?? "").slice(0, 120) })} {!ours && t("askHide")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>{t("cancel")}</Button>
            {!ours && !hidden && <Button variant="outline" disabled={busy} onClick={() => void act("hide")}>{t("hideInstead")}</Button>}
            <Button variant="destructive" disabled={busy} onClick={() => void act("delete")}>{t("deleteYes")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
