"use client";

import { useTranslations } from "next-intl";

import type { TabProps } from "@/components/drip/campaign-messages";
import { Box, Chip, Hint, List, Row } from "@/components/drip/parts";

export function CampaignWho({ campaign, setup, canEdit, onChange }: TabProps) {
  const t = useTranslations("Drip.who");
  const open = setup.stages.filter((stage) => stage.kind === "open");
  const chosen = open.filter((stage) => campaign.stage_ids.includes(stage.id));

  return (
    <div className="space-y-5">
      <Box title={t("stages")} text={t("stagesText")}>
        <div className="flex flex-wrap gap-2">
          {open.map((stage) => {
            const on = campaign.stage_ids.includes(stage.id);
            return (
              <Chip
                key={stage.id}
                pressed={on}
                disabled={!canEdit}
                onClick={() =>
                  onChange({
                    stage_ids: on ? campaign.stage_ids.filter((id) => id !== stage.id) : [...campaign.stage_ids, stage.id],
                  })
                }
              >
                <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: stage.color }} />
                {stage.name}
              </Chip>
            );
          })}
        </div>
        {chosen.length === 0 && <Hint>{t("noStage")}</Hint>}
      </Box>

      <Box title={t("quiet")} text={t("quietText")}>
        <div className="flex flex-wrap gap-2">
          {[false, true].map((include) => (
            <Chip
              key={String(include)}
              pressed={campaign.include_quiet === include}
              disabled={!canEdit}
              onClick={() => onChange({ include_quiet: include })}
            >
              {t(include ? "includeQuiet" : "leaveQuiet")}
            </Chip>
          ))}
        </div>
      </Box>

      <Box title={t("leftOut")}>
        <List>
          {(["stopped", "waiting", "otherDrip", "date"] as const).map((key) => (
            <Row key={key} className="text-sm text-foreground">
              {t(`out.${key}`)}
            </Row>
          ))}
        </List>
      </Box>
    </div>
  );
}
