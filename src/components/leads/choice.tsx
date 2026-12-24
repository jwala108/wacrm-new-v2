import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** One row of a list where exactly one can be picked. */
export function Choice({
  on,
  onPick,
  title,
  text,
  textTone,
  icon,
  extra,
  disabled,
}: {
  on: boolean;
  onPick: () => void;
  title: string;
  text?: string;
  textTone?: "bad";
  icon?: ReactNode;
  extra?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex min-h-14 w-full items-center gap-3 rounded-xl border-2 px-3.5 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        on ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-foreground">{title}</span>
        {text && (
          <span className={cn("block text-xs", textTone === "bad" ? "text-destructive" : "text-muted-foreground")}>
            {text}
          </span>
        )}
      </span>
      {extra && <span className="shrink-0 text-sm font-semibold text-primary">{extra}</span>}
    </button>
  );
}
