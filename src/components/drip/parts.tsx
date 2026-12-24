"use client";

import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export function Box({
  title,
  text,
  aside,
  children,
  className,
}: {
  title: string;
  text?: string;
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("space-y-4 rounded-xl border border-border bg-card p-5", className)}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {text && <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-border rounded-lg border border-border">{children}</div>;
}

export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center gap-3 p-3.5", className)}>{children}</div>;
}

const PILL = {
  plain: "bg-muted text-muted-foreground",
  good: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  todo: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

export function Pill({ tone = "plain", children }: { tone?: keyof typeof PILL; children: ReactNode }) {
  return (
    <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", PILL[tone])}>{children}</span>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm text-amber-700 dark:text-amber-300">{children}</p>;
}

export function Pick({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 min-w-0 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

export function Chip({ pressed, className, ...props }: ComponentProps<"button"> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        pressed
          ? "border-primary bg-primary/10 text-foreground"
          : "border-border bg-background text-muted-foreground hover:bg-muted",
        className,
      )}
      {...props}
    />
  );
}
