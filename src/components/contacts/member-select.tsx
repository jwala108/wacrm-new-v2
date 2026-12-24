"use client";

import { canTakeLeads, memberName, type Member } from "@/hooks/use-members";
import { cn } from "@/lib/utils";

/** Native select of the members who can work with customers. */
export function MemberSelect({
  id,
  members,
  value,
  onChange,
  emptyLabel,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  members: Member[];
  value: string | null;
  onChange: (userId: string | null) => void;
  /** What "nobody" is called here. */
  emptyLabel: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
      className={cn(
        "h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary disabled:opacity-60",
        className,
      )}
    >
      <option value="">{emptyLabel}</option>
      {members
        .filter((m) => canTakeLeads(m) || m.user_id === value)
        .map((m) => (
          <option key={m.user_id} value={m.user_id}>
            {memberName(m)}
          </option>
        ))}
    </select>
  );
}
