"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { dayInZone, isoDay, soonDays, utcDay } from "@/lib/days";
import { cn } from "@/lib/utils";

// 5 January 2026 was a Monday.
const WEEK = Array.from({ length: 7 }, (_, i) => isoDay(2026, 0, 5 + i));

function useDayFormat() {
  const locale = useLocale();
  return (day: string, options: Intl.DateTimeFormatOptions) =>
    utcDay(day).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
}

/** One month of days, Monday first, with arrows to the months around it. */
export function MonthGrid({
  start,
  first,
  last,
  isOff,
  lookOf,
  onPick,
}: {
  /** A day in the month shown first. */
  start: string;
  /** No going back before, or on after, the month of these days. */
  first?: string;
  last?: string;
  isOff: (day: string) => boolean;
  /** "picked", or "between" two picked days. */
  lookOf: (day: string) => "picked" | "between" | null;
  onPick: (day: string) => void;
}) {
  const t = useTranslations("Drip.calendar");
  const format = useDayFormat();
  const [shown, setShown] = useState(start.slice(0, 7));
  const [year, month] = shown.split("-").map(Number);
  const move = (by: number) => setShown(isoDay(year, month - 1 + by, 1).slice(0, 7));
  const lead = (utcDay(`${shown}-01`).getUTCDay() + 6) % 7;
  const days = Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, i) =>
    isoDay(year, month - 1, i + 1),
  );

  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="icon" aria-label={t("back")} disabled={first !== undefined && shown <= first.slice(0, 7)} onClick={() => move(-1)}>
          <ChevronLeft />
        </Button>
        <strong className="text-sm font-semibold" aria-live="polite">
          {format(`${shown}-01`, { month: "long", year: "numeric" })}
        </strong>
        <Button type="button" variant="ghost" size="icon" aria-label={t("next")} disabled={last !== undefined && shown >= last.slice(0, 7)} onClick={() => move(1)}>
          <ChevronRight />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {WEEK.map((day) => (
          <span key={day} className="py-1 text-xs text-muted-foreground">
            {format(day, { weekday: "short" })}
          </span>
        ))}
        {days.map((day, i) => {
          const look = lookOf(day);
          return (
            <button
              key={day}
              type="button"
              style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
              disabled={isOff(day)}
              aria-pressed={look !== null}
              aria-label={format(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
              onClick={() => onPick(day)}
              className={cn(
                "h-9 rounded-md bg-muted max-lg:h-11 max-lg:text-base text-foreground hover:bg-primary/20 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted-foreground/50",
                look === "picked" && "bg-primary text-primary-foreground hover:bg-primary",
                look === "between" && "bg-primary/15",
              )}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Month calendar. Today, past days and closed weekdays cannot be picked. */
export function DayCalendar({
  value,
  onPick,
  timezone,
  openDays,
  disabled,
}: {
  value: string | null;
  onPick: (day: string) => void;
  timezone: string;
  /** Weekdays the business works, 0 = Sunday. */
  openDays: number[];
  disabled?: boolean;
}) {
  const t = useTranslations("Drip.calendar");
  const format = useDayFormat();
  const inDays = new Intl.RelativeTimeFormat(useLocale(), { numeric: "auto" });
  const [today] = useState(() => dayInZone(new Date(), timezone));
  const isClosed = (day: string) => !openDays.includes(utcDay(day).getUTCDay());
  const closed = WEEK.filter(isClosed);

  return (
    <div className="rounded-lg border border-border bg-background p-3" data-testid="day-calendar">
      {/* One tap for the usual days on a phone. */}
      <div className="mb-3 flex gap-2 lg:hidden">
        {soonDays(today, openDays).map(({ day, away }) => (
          <button
            key={day}
            type="button"
            disabled={disabled}
            aria-pressed={day === value}
            onClick={() => onPick(day)}
            className={cn(
              "h-11 min-w-0 flex-1 rounded-lg border px-1 text-sm font-medium first-letter:uppercase",
              day === value ? "border-primary bg-primary-soft text-primary" : "border-border text-foreground active:bg-muted",
            )}
          >
            {inDays.format(away, "day")}
          </button>
        ))}
      </div>
      <MonthGrid
        start={value ?? today}
        first={today}
        isOff={(day) => !!disabled || day <= today || isClosed(day)}
        lookOf={(day) => (day === value ? "picked" : null)}
        onPick={onPick}
      />
      {closed.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("closed", { days: closed.map((day) => format(day, { weekday: "long" })).join(", ") })}
        </p>
      )}
    </div>
  );
}
