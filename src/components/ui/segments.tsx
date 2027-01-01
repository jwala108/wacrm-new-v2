"use client";

import { cn } from "@/lib/utils";

/** A few choices side by side, one of them on. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onPick,
  disabled,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onPick: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex gap-1 rounded-xl bg-muted p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => o.value !== value && onPick(o.value)}
          className={cn(
            "min-h-10 min-w-0 flex-1 max-sm:flex-auto rounded-lg px-1.5 text-sm sm:px-3 font-medium transition-colors disabled:opacity-60",
            o.value === value
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
