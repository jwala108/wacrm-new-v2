"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { putLeadStage } from "@/lib/capi/client";
import type { LeadStage } from "@/types";

/** Moves the lead to one of the account's own closed stages. */
export function CloseLead({
  contactId,
  name,
  stages,
  size,
  onClosed,
}: {
  contactId: string;
  name: string;
  stages: LeadStage[];
  size?: "sm";
  onClosed: () => void;
}) {
  const t = useTranslations("Drip.needsYou");
  const tStages = useTranslations("LeadStages");
  const [busy, setBusy] = useState(false);
  const closed = stages.filter((stage) => stage.kind === "closed");
  if (closed.length === 0) return null;

  async function close(stage: LeadStage) {
    setBusy(true);
    try {
      const result = await putLeadStage(
        contactId,
        { stage_id: stage.id },
        { confirmText: (event) => tStages("confirmSend", { event }), failMessage: tStages("changeFailed") },
      );
      if (result === "cancelled") return;
      toast.success(t("closed", { name, stage: stage.name }));
      onClosed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tStages("changeFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button type="button" variant="outline" size={size} disabled={busy} aria-label={t("closeFor", { name })} />}
      >
        {busy && <Loader2 className="animate-spin" />}
        {t("close")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="border-border bg-popover">
        {closed.map((stage) => (
          <DropdownMenuItem key={stage.id} onClick={() => void close(stage)}>
            <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: stage.color }} />
            {stage.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
