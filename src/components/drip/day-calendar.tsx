"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Days are plain "2026-12-30" strings, so no time zone can shift them. */
export const dayInZone = (at: Date, timeZone: string) =>
  at.toLocaleDateString("sv-SE", { timeZone });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const iso = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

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
  const locale = useLocale();
  const [today] = useState(() => dayInZone(new Date(), timezone));
  const [shown, setShown] = useState(() => (value ?? today).slice(0, 7));
  const [year, month] = shown.split("-").map(Number);
  const move = (by: number) => setShown(iso(year, month - 1 + by, 1).slice(0, 7));

  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    utc(day).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
  // 5 January 2026 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => iso(2026, 0, 5 + i));
  const closed = weekdays.filter((day) => !openDays.includes(utc(day).getUTCDay()));
  const lead = (utc(iso(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, i) =>
    iso(year, month - 1, i + 1),
  );

  return (
    <div className="rounded-lg border border-border bg-background p-3" data-testid="day-calendar">
      <div className="mb-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="icon" aria-label={t("back")} disabled={shown <= today.slice(0, 7)} onClick={() => move(-1)}>
          <ChevronLeft />
        </Button>
        <strong className="text-sm font-semibold" aria-live="polite">
          {format(`${shown}-01`, { month: "long", year: "numeric" })}
        </strong>
        <Button type="button" variant="ghost" size="icon" aria-label={t("next")} onClick={() => move(1)}>
          <ChevronRight />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {weekdays.map((day) => (
          <span key={day} className="py-1 text-xs text-muted-foreground">
            {format(day, { weekday: "short" })}
          </span>
        ))}
        {days.map((day, i) => (
          <button
            key={day}
            type="button"
            style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
            disabled={disabled || day <= today || !openDays.includes(utc(day).getUTCDay())}
            aria-pressed={day === value}
            aria-label={format(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            onClick={() => onPick(day)}
            className={cn(
              "h-9 rounded-md bg-muted text-foreground hover:bg-primary/20 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted-foreground/50",
              day === value && "bg-primary text-primary-foreground hover:bg-primary",
            )}
          >
            {i + 1}
          </button>
        ))}
      </div>
      {closed.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("closed", { days: closed.map((day) => format(day, { weekday: "long" })).join(", ") })}
        </p>
      )}
    </div>
  );
}
