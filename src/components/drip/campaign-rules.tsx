"use client";

import { useLocale, useTranslations } from "next-intl";

import type { TabProps } from "@/components/drip/campaign-messages";
import { Box, Chip, Hint, List, Pick, Pill, Row } from "@/components/drip/parts";
import { Switch } from "@/components/ui/switch";
import { listTimeZones } from "@/lib/automations/time-of-day";

export const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
const RESTART = [null, 30, 90];

/** 0 = Sunday. 4 January 2026 was one. */
export const dayName = (day: number, locale: string) =>
  new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" });

export const clockText = (time: string, locale: string) =>
  time.startsWith("24")
    ? "24:00"
    : new Date(`2026-01-05T${time.slice(0, 5)}:00Z`).toLocaleTimeString(locale, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC",
      });

const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

export function CampaignRules({ campaign, canEdit, onChange }: TabProps) {
  const t = useTranslations("Drip.rules");
  const locale = useLocale();
  const from = campaign.send_from.slice(0, 5);
  const to = campaign.send_to.slice(0, 5);
  const days = campaign.send_days;

  return (
    <div className="space-y-5">
      <Box title={t("stops")} text={t("stopsText")}>
        <List>
          {(["reply", "stop", "team"] as const).map((key) => (
            <Row key={key}>
              <span className="min-w-0 flex-1 text-sm">{t(`stop.${key}`)}</span>
              <Pill>{t("always")}</Pill>
            </Row>
          ))}
          <Row>
            <span className="min-w-0 flex-1 text-sm">{t("stop.stage")}</span>
            <Switch
              aria-label={t("stop.stage")}
              checked={campaign.stop_on_stage_change}
              disabled={!canEdit}
              onCheckedChange={(on) => onChange({ stop_on_stage_change: on })}
            />
          </Row>
        </List>
      </Box>

      <Box title={t("hours")} text={t("hoursText")}>
        <div className="flex flex-wrap gap-2">
          {MONDAY_FIRST.map((day) => (
            <Chip
              key={day}
              pressed={days.includes(day)}
              disabled={!canEdit}
              onClick={() => onChange({ send_days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort() })}
            >
              {dayName(day, locale)}
            </Chip>
          ))}
        </div>
        {days.length === 0 && <Hint>{t("noDay")}</Hint>}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t("from")}</span>
          <Pick aria-label={t("start")} disabled={!canEdit} value={from} onChange={(e) => onChange({ send_from: e.target.value })}>
            {[...new Set([...HOURS, from])].filter((h) => h < to).sort().map((h) => (
              <option key={h} value={h}>
                {clockText(h, locale)}
              </option>
            ))}
          </Pick>
          <span>{t("to")}</span>
          <Pick aria-label={t("end")} disabled={!canEdit} value={to} onChange={(e) => onChange({ send_to: e.target.value })}>
            {[...new Set([...HOURS, to])].filter((h) => h > from).sort().map((h) => (
              <option key={h} value={h}>
                {clockText(h, locale)}
              </option>
            ))}
          </Pick>
          <Pick aria-label={t("timezone")} className="max-w-56" disabled={!canEdit} value={campaign.timezone} onChange={(e) => onChange({ timezone: e.target.value })}>
            {listTimeZones(campaign.timezone).map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </Pick>
        </div>
      </Box>

      <Box
        title={t("again")}
        text={t("againText")}
        aside={
          <Pick
            aria-label={t("again")}
            disabled={!canEdit}
            value={campaign.restart_after_days ?? ""}
            onChange={(e) => onChange({ restart_after_days: e.target.value ? Number(e.target.value) : null })}
          >
            {RESTART.map((count) => (
              <option key={count ?? "never"} value={count ?? ""}>
                {count === null ? t("never") : t("after", { days: count })}
              </option>
            ))}
          </Pick>
        }
      />
    </div>
  );
}
