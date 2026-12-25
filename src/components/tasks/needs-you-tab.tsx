"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";

import { api, type StagesData } from "@/components/agents/setup/shared";
import { SuggestionItem } from "@/components/agents/setup/stages-panel";
import { NeedsYou } from "@/components/drip/needs-you";
import { Box, Pill } from "@/components/drip/parts";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";

/** Every lead that Drip, a date message or the AI agent could not finish. */
export function NeedsYouTab({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) {
  const t = useTranslations("Tasks.needs");
  const { setup, failed } = useFollowUpSetup();
  const [stages, setStages] = useState<StagesData | null>(null);

  const load = useCallback(async () => {
    // Without it the other list still shows.
    const data = await api<StagesData>("/api/ai/lead-stages").catch(() => null);
    if (data) setStages(data);
    onChanged();
  }, [onChanged]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (failed) return <p className="text-sm text-destructive">{t("loadFailed")}</p>;
  if (!setup) return <Loader2 className="mx-auto size-6 animate-spin text-primary" />;
  return (
    <div className="space-y-5">
      <NeedsYou setup={setup} canEdit={canEdit} onChanged={onChanged} />
      {stages && stages.pending.length > 0 && (
        <Box title={t("stages")} text={t("stagesText")} aside={<Pill tone="todo">{stages.pending.length}</Pill>}>
          <ul className="space-y-2 text-sm">
            {stages.pending.map((row) => (
              <SuggestionItem key={row.id} row={row} stages={stages.stages} canDecide={canEdit} reload={load} />
            ))}
          </ul>
        </Box>
      )}
    </div>
  );
}
