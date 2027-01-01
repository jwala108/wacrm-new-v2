"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { useView } from "@/hooks/use-view";
import type { Today } from "@/lib/dashboard/today";
import { hrefClosed } from "@/lib/features/view";
import { cn } from "@/lib/utils";
import { useHas } from "./works-row";

const BOX = "flex flex-col rounded-2xl border border-border bg-card p-3.5 text-left active:bg-muted";

/** A phone's first look: how many wait for me, each number opening its list. */
export function WaitingBoxes({ today, onHot }: { today: Today; onHot: () => void }) {
  const t = useTranslations("Dashboard.board.boxes");
  const { closed } = useView();
  const has = useHas();
  const boxes = [
    { key: "reply", count: today.waiting.count, href: "/inbox?filter=reply", urgent: true },
    { key: "overdue", count: today.overdue.count, href: "/tasks", urgent: true },
    { key: "needs", count: today.needs, href: "/tasks?tab=needs-you", urgent: false },
  ].filter((box) => !hrefClosed(closed, box.href));
  const face = (key: string, count: number, urgent: boolean) => (
    <>
      <span className={cn("flex items-center justify-between text-3xl font-semibold tabular-nums", urgent && count > 0 && "text-destructive")}>
        {count}
        <ChevronRight aria-hidden className="size-5 text-muted-foreground" />
      </span>
      <span className="mt-0.5 text-sm text-muted-foreground">{t(key)}</span>
    </>
  );
  return (
    <section aria-label={t("title")} className="lg:hidden" data-testid="waiting-boxes">
      <div className="grid grid-cols-2 gap-2.5">
        {boxes.map(({ key, count, href, urgent }) => (
          <Link key={key} href={href} className={BOX}>{face(key, count, urgent)}</Link>
        ))}
        {has("score") && <button type="button" onClick={onHot} className={BOX}>{face("hot", today.hot.count, false)}</button>}
      </div>
    </section>
  );
}

/** What the boxes already say. */
export const IN_BOXES: readonly string[] = ["late", "overdue", "needs", "hot"];
