"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Ban, FlaskConical, MoreVertical } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** True when it worked. Says why when it did not. */
function useSetBlocked(contactId: string, onDone: (blocked: boolean) => void) {
  const t = useTranslations("Inbox.block");
  const [busy, setBusy] = useState(false);
  async function change(blocked: boolean) {
    setBusy(true);
    const response = await fetch("/api/whatsapp/block", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contact_id: contactId, blocked }),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      const { message } = (await response?.json().catch(() => null)) ?? {};
      toast.error(t(blocked ? "blockFailed" : "unblockFailed"), { description: message ?? undefined });
      return false;
    }
    onDone(blocked);
    return true;
  }
  return { busy, change };
}

/** The chat as a test customer in AI Agent > Lab, without the name and number. */
function useMakeTestCustomer(conversationId: string | undefined) {
  const t = useTranslations("Lab");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function make() {
    setBusy(true);
    const wait = toast.loading(t("fromChatWait"));
    const response = await fetch("/api/ai/lab/customers/from-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation_id: conversationId }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) return void toast.error(body?.error ?? t("failed"), { id: wait });
    toast.success(t("fromChatDone", { name: body.name }), { id: wait, action: { label: t("openLab"), onClick: () => router.push("/agents?tab=lab") } });
  }
  return { busy, make };
}

/** What is done less often with a chat. `testFrom`: the chat to make a test customer of, for who may. */
export function ChatMenu({ contactId, canBlock, late, onDone, testFrom, children }: {
  contactId: string;
  canBlock: boolean;
  /** Meta blocks only people who wrote in the last 24 hours, so this says why it is off. */
  late: boolean;
  onDone: (blocked: boolean) => void;
  testFrom?: string;
  /** What comes first in the menu. */
  children?: ReactNode;
}) {
  const t = useTranslations("Inbox.block");
  const tLab = useTranslations("Lab");
  const { busy: making, make } = useMakeTestCustomer(testFrom);
  const [asking, setAsking] = useState(false);
  const { busy, change } = useSetBlocked(contactId, onDone);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("more")}
          className="tap inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground sm:size-10"
        >
          <MoreVertical className="size-5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60 border-border bg-popover">
          {children}
          {testFrom && (
            <DropdownMenuItem disabled={making} onClick={() => void make()} className="items-start text-sm">
              <FlaskConical className="mt-0.5 mr-1 size-3.5" />
              <span>
                {tLab("fromChat")}
                <span className="block text-xs text-muted-foreground">{tLab("fromChatHint")}</span>
              </span>
            </DropdownMenuItem>
          )}
          {canBlock && <DropdownMenuItem
            variant="destructive"
            disabled={late}
            onClick={() => setAsking(true)}
            className="items-start text-sm"
          >
            <Ban className="mt-0.5 mr-1 size-3.5" />
            <span>
              {t("block")}
              {late && <span className="block text-xs text-muted-foreground">{t("late")}</span>}
            </span>
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("askTitle")}</DialogTitle>
            <DialogDescription>{t("askText")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>{t("cancel")}</Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => (await change(true)) && setAsking(false)}
            >
              {t("block")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Stands where the message box was. */
export function BlockedBar({ contactId, canUnblock, onDone }: { contactId: string; canUnblock: boolean; onDone: (blocked: boolean) => void }) {
  const t = useTranslations("Inbox.block");
  const { busy, change } = useSetBlocked(contactId, onDone);
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-border bg-card px-5 py-3.5 text-sm">
      <span>
        <strong className="font-semibold text-red-700 dark:text-red-400">{t("blocked")}.</strong> {t("blockedText")}
        {!canUnblock && <span className="block text-xs text-muted-foreground">{t("askAdmin")}</span>}
      </span>
      {canUnblock && (
        <Button variant="outline" disabled={busy} onClick={() => void change(false)}>{t("unblock")}</Button>
      )}
    </div>
  );
}
