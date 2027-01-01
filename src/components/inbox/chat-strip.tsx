"use client";

import { useEffect, useState, type ReactNode } from "react";

import { LeadStageCell } from "@/components/contacts/lead-stage-cell";
import { createClient } from "@/lib/supabase/client";
import type { LeadStage } from "@/types";

/** Under a phone's top row: the stage, the next date and who answers, each one tap away. */
export function ChatStrip({ contactId, stage, canEdit, onChanged, children }: {
  contactId: string;
  /** As the list shows it; another name here means it was changed elsewhere. */
  stage?: string | null;
  canEdit: boolean;
  onChanged?: () => void;
  children: ReactNode;
}) {
  const [stages, setStages] = useState<LeadStage[]>([]);
  const [now, setNow] = useState<{ contactId: string; stageId: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void createClient().from("lead_stages").select("*").order("position").then(({ data }) => {
      if (!cancelled && data) setStages(data as LeadStage[]);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void createClient().from("contacts").select("lead_stage_id").eq("id", contactId).maybeSingle().then(({ data }) => {
      if (!cancelled && data) setNow({ contactId, stageId: data.lead_stage_id });
    });
    return () => {
      cancelled = true;
    };
  }, [contactId, stage]);

  return (
    <div data-testid="chat-strip" className="slide-row flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-3 lg:hidden">
      {now?.contactId === contactId && stages.length > 0 && (
        <LeadStageCell
          large
          contactId={contactId}
          stageId={now.stageId}
          stages={stages}
          canEdit={canEdit}
          onChanged={(_, stageId) => {
            setNow({ contactId, stageId });
            onChanged?.();
          }}
        />
      )}
      {children}
    </div>
  );
}
