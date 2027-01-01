"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface SwipeAction {
  key: string;
  label: string;
  Icon: typeof import("lucide-react").Pin;
  tone: string;
  run: () => void;
}

/** A row that slides left to show what can be done. The browser does the sliding. */
export function SwipeRow({ actions, children }: { actions: SwipeAction[]; children: ReactNode }) {
  return (
    <div
      data-swipe
      // Only one row stays open.
      onTouchStart={(e) => {
        for (const row of document.querySelectorAll("[data-swipe]")) {
          if (row !== e.currentTarget && row.scrollLeft > 0) row.scrollTo({ left: 0, behavior: "smooth" });
        }
      }}
      className="slide-row flex snap-x snap-mandatory"
    >
      <div className="w-full snap-start">{children}</div>
      <div className="flex snap-end">
        {actions.map(({ key, label, Icon, tone, run }) => (
          <button
            key={key}
            type="button"
            onClick={(e) => {
              e.currentTarget.closest("[data-swipe]")?.scrollTo({ left: 0, behavior: "smooth" });
              run();
            }}
            className={cn("flex w-20 flex-col items-center justify-center gap-1.5 px-1 text-center text-xs leading-tight font-medium", tone)}
          >
            <Icon aria-hidden className="size-5.5" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
