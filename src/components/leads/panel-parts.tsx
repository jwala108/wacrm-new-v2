"use client";

import type { ComponentProps, ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

/** One line of the lead panel: what it is on the left, the rest beside it. */
export function PanelRow({ label, children, ...props }: { label: string; children: ReactNode } & ComponentProps<"section">) {
  return (
    <section aria-label={label} className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2.5" {...props}>
      <span className="pt-2.5 text-[13px] leading-5 text-muted-foreground max-lg:pt-3 max-lg:text-sm">{label}</span>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** What stands in a row: always as tall as the next one. */
export function PanelLine({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex min-h-10 items-center gap-2 py-1 text-sm max-lg:min-h-11 max-lg:text-base text-foreground", className)} {...props} />;
}

export function PanelNote({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("-mt-1 pb-2 text-[13px] leading-snug wrap-break-word text-muted-foreground", className)} {...props} />;
}

/** A small thing to do, quiet until the mouse is on it. */
export function Act({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "shrink-0 cursor-pointer rounded py-1.5 text-[13px] max-lg:text-sm text-muted-foreground max-lg:tap outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

/** A part of the panel that opens on click. */
export function Fold({ title, hint, open, onToggle, children, ...props }: {
  title: string;
  hint?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
} & Omit<ComponentProps<"section">, "title" | "onToggle">) {
  return (
    <section aria-label={title} className="border-b border-border" {...props}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-4 text-left text-sm max-lg:min-h-13 max-lg:text-base font-medium outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="shrink-0">{title}</span>
        {hint ? <span className="ml-auto truncate pl-3 text-[13px] font-normal text-muted-foreground">{hint}</span> : null}
      </button>
      {open ? <div className="space-y-3 px-4 pt-1 pb-4">{children}</div> : null}
    </section>
  );
}
