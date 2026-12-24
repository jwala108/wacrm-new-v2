"use client";

import { Phone } from "lucide-react";
import { useTranslations } from "next-intl";

import { dialLink } from "@/lib/inbox/row-status";
import { cn } from "@/lib/utils";
import type { Contact } from "@/types";

/** Opens the dialer on a phone. A computer has none, there the window shows the number. */
export function CallButton({
  contact,
  name,
  onCall,
  className,
}: {
  contact: Contact | undefined;
  name: string;
  /** Asks how the call went. Left out for people who can only look. */
  onCall?: (contact: Contact) => void;
  className?: string;
}) {
  const t = useTranslations("Inbox.call");
  const href = dialLink(contact?.phone);
  if (!contact || !href) return null;
  return (
    <a
      href={href}
      aria-label={t("callName", { name })}
      title={t("callName", { name })}
      onClick={(event) => {
        if (!onCall) return;
        if (!window.matchMedia("(pointer: coarse)").matches) event.preventDefault();
        onCall(contact);
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary hover:text-primary",
        className,
      )}
    >
      <Phone className="size-4" />
    </a>
  );
}
