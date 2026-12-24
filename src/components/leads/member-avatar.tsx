import { PresenceDot } from "@/components/presence/presence-dot";
import type { PresenceStatus } from "@/lib/presence";
import { cn } from "@/lib/utils";

/** Two letters for "Priya Nair", one for "Priya". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words[words.length - 1] : ""]
    .map((w) => [...(w ?? "")][0] ?? "")
    .join("")
    .toUpperCase();
}

/** A round picture or initials, with the online dot when `presence` is given. */
export function MemberAvatar({
  name,
  url,
  presence,
  className,
}: {
  name: string;
  url?: string | null;
  presence?: PresenceStatus;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex size-9 shrink-0", className)} aria-hidden>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- small, already sized picture
        <img src={url} alt="" className="size-full rounded-full object-cover" />
      ) : (
        <span className="grid size-full place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
          {initials(name) || "?"}
        </span>
      )}
      {presence && (
        <PresenceDot status={presence} className="absolute right-0 bottom-0 ring-2 ring-card" />
      )}
    </span>
  );
}
