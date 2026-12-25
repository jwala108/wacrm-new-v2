"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { History, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { ask } from "@/components/settings/meta-pages/parts";
import { Button } from "@/components/ui/button";

/** Brings the older messages of this one chat, only when somebody asks. */
export function OldMessages({ conversationId, done, onBrought }: { conversationId: string; done: boolean; onBrought?: () => void }) {
  const t = useTranslations("Inbox.oldMessages");
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<number | null>(null);

  async function bring() {
    setBusy(true);
    const { ok, answer } = await ask("/api/channels/history", "POST", { conversation_id: conversationId });
    setBusy(false);
    if (!ok) {
      toast.error(t("failed"), { description: answer.message });
      return;
    }
    setAdded(answer.added);
    if (answer.added) onBrought?.();
  }

  if (done || added !== null) {
    return (
      <p role="status" className="text-center text-xs text-muted-foreground">
        {t("oldest")} {added !== null && t("came", { count: added })}
      </p>
    );
  }
  return (
    <div className="flex justify-center">
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void bring()}>
        {busy ? <Loader2 className="animate-spin" /> : <History />}
        {t("bring")}
      </Button>
    </div>
  );
}
