"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { LastCell } from "@/components/contacts/contact-cells";
import { LeadSourceIcon } from "@/components/contacts/lead-source-icon";
import type { Column } from "@/lib/contacts/columns";
import type { ContactChat } from "@/lib/contacts/contact-list";
import { avatarInitial, avatarTint } from "@/lib/inbox/avatar-tint";
import { shortAge } from "@/lib/inbox/row-status";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact, LeadStage } from "@/types";

/** One lead on a phone: who, where they stand and who spoke last. All of it opens the lead. */
export function ContactPhoneRow({ contact, chat, stage, now, checked, score, allowed, onOpen }: {
  contact: Contact;
  chat: ContactChat;
  stage?: LeadStage;
  now: number;
  /** Set while leads are being chosen. */
  checked?: boolean;
  score?: ReactNode;
  /** What the owner hid for this person stays hidden here too. */
  allowed: (column: Column) => boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("Contacts.page");
  const locale = useLocale();
  const name = contact.name || contactHandle(contact);
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onOpen}
      className={cn(
        "flex w-full items-center gap-3.5 border-b border-border/60 px-4 py-2.5 text-left active:bg-muted/60",
        checked && "bg-primary-soft",
      )}
    >
      <span className={cn("flex size-13 shrink-0 items-center justify-center rounded-full text-xl", checked ? "bg-primary text-primary-foreground" : avatarTint(contact.id))}>
        {checked ? <Check aria-hidden className="size-6" />
          : contact.avatar_url ? <img src={contact.avatar_url} alt="" className="size-full rounded-full object-cover" />
          : avatarInitial(name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-[17px] leading-6 font-medium">{name}</span>
          <span className="ml-auto shrink-0 text-[13px] text-muted-foreground">
            {chat.last_at ? allowed("last") && <LastCell chat={chat} now={now} /> : allowed("added") && shortAge(contact.created_at, now, locale)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-[15px] leading-5 text-muted-foreground">
          {allowed("source") && <LeadSourceIcon source={contact.lead_source ?? "manual"} maybeAd={Boolean(contact.source_hint)} />}
          {stage && allowed("stage") && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />}
          <span className="truncate">{stage && allowed("stage") ? stage.name : allowed("phone") ? contact.phone : null}</span>
          {score && allowed("score") && <span className="ml-auto shrink-0">{score}</span>}
        </span>
      </span>
    </button>
  );
}
