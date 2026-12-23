"use client"

import { useEffect, type ReactNode } from "react"
import { useLocale, type useTranslations } from "next-intl"

import { Input } from "@/components/ui/input"
import { browserTimeZone, listTimeZones } from "@/lib/automations/time-of-day"
import { cn } from "@/lib/utils"
import type { TimeBasedTriggerConfig } from "@/types"

/** 2023-01-01 was a Sunday, so day n of that week is weekday n. */
function weekdayName(day: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2023, 0, 1 + day)),
  )
}

const WEEK = [1, 2, 3, 4, 5, 6, 0]
const LABEL = "mb-1 block text-xs font-medium text-muted-foreground"
const SELECT =
  "w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"

export function TimeBasedConfig({
  config,
  onChange,
  stages,
  tagSelect,
  t,
}: {
  config: Partial<TimeBasedTriggerConfig>
  onChange: (c: Record<string, unknown>) => void
  stages: { id: string; name: string }[]
  tagSelect: (value: string, onChange: (v: string) => void) => ReactNode
  t: ReturnType<typeof useTranslations>
}) {
  const locale = useLocale()

  // What the fields show is what gets saved, also when left untouched.
  useEffect(() => {
    if (config.days && config.time && config.timezone && config.audience) return
    onChange({
      days: config.days ?? [1, 2, 3, 4, 5],
      time: config.time ?? "10:00",
      timezone: config.timezone ?? browserTimeZone(),
      audience: config.audience ?? "stage",
      audience_id: config.audience_id ?? "",
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const days = config.days ?? []
  const set = (patch: Partial<TimeBasedTriggerConfig>) => onChange({ ...config, ...patch })

  return (
    <div className="space-y-3">
      <div>
        <span className={LABEL}>{t("timeBased.days")}</span>
        <div className="flex flex-wrap gap-1">
          {WEEK.map((day) => {
            const on = days.includes(day)
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() => set({ days: on ? days.filter((d) => d !== day) : [...days, day] })}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs",
                  on
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-muted text-muted-foreground",
                )}
              >
                {weekdayName(day, locale)}
              </button>
            )
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className={LABEL}>{t("timeBased.time")}</span>
          <Input
            type="time"
            value={config.time ?? ""}
            onChange={(e) => set({ time: e.target.value })}
            className="bg-muted text-foreground"
          />
        </label>
        <label>
          <span className={LABEL}>{t("timeBased.timezone")}</span>
          <select
            value={config.timezone ?? ""}
            onChange={(e) => set({ timezone: e.target.value })}
            className={SELECT}
          >
            {listTimeZones(config.timezone).map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className={LABEL}>{t("timeBased.audience")}</span>
        <select
          value={config.audience ?? "stage"}
          onChange={(e) => set({ audience: e.target.value as "tag" | "stage", audience_id: "" })}
          className={SELECT}
        >
          <option value="stage">{t("timeBased.audienceStage")}</option>
          <option value="tag">{t("timeBased.audienceTag")}</option>
        </select>
      </label>
      {config.audience === "tag" ? (
        tagSelect(config.audience_id ?? "", (audience_id) => set({ audience_id }))
      ) : (
        <select
          aria-label={t("timeBased.audienceStage")}
          value={config.audience_id ?? ""}
          onChange={(e) => set({ audience_id: e.target.value })}
          className={SELECT}
        >
          <option value="">{t("timeBased.selectStage")}</option>
          {stages.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.name}
            </option>
          ))}
        </select>
      )}
      <p className="text-[11px] text-muted-foreground">{t("timeBased.hint")}</p>
    </div>
  )
}
