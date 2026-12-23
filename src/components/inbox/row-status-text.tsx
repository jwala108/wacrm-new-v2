"use client";

import { useLocale, useTranslations } from "next-intl";

import { useNeedText } from "@/components/drip/needs-you";
import { shortAge, type RowStatus } from "@/lib/inbox/row-status";
import { cn } from "@/lib/utils";

/** "Reply pending · 12h" in red, "Follow-up late · 1d" in amber, the rest in grey. */
export function RowStatusText({ status, now, className }: { status: RowStatus; now: number; className?: string }) {
  const t = useTranslations("Inbox.rowStatus");
  const locale = useLocale();
  const needText = useNeedText();

  const day = (at: string) =>
    new Date(at).toDateString() === new Date(now).toDateString()
      ? t("today")
      : new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const text = {
    reply: () => t("reply", { age: shortAge((status as { at: string }).at, now, locale) }),
    late: () => t("late", { age: shortAge((status as { at: string }).at, now, locale) }),
    needs_you: () => t("needed", { age: shortAge((status as { at: string }).at, now, locale) }),
    date: () => t("date", { day: day((status as { at: string }).at) }),
    none: () => t("none"),
    closed: () => t("closed"),
  }[status.kind]();

  return (
    <span
      data-testid="row-status"
      data-kind={status.kind}
      title={status.kind === "needs_you" ? needText(status) : undefined}
      className={cn(
        "truncate",
        status.kind === "reply" && "font-medium text-red-700 dark:text-red-400",
        (status.kind === "late" || status.kind === "needs_you") && "font-medium text-amber-700 dark:text-amber-400",
        className,
      )}
    >
      {text}
    </span>
  );
}
