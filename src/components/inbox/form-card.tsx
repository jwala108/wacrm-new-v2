"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ClipboardList, Lock } from "lucide-react";

import { Answers, type FormLead } from "@/components/contacts/form-answers";
import { GoogleIcon, MetaIcon } from "@/components/inbox/row-icons";
import { placeNotes } from "@/lib/leads/notes";
import { createClient } from "@/lib/supabase/client";
import type { Contact, Message } from "@/types";

interface Form extends FormLead {
  at: string;
  source: string;
  /** 'landing' for our own pages. */
  page_id: string;
}

/** The forms this lead filled in, placed among the messages. */
export function useLeadForms(contactId: string | undefined, newest: string | null | undefined, messages: Message[], hasOlder: boolean) {
  const [loaded, setLoaded] = useState<{ contactId: string; forms: Form[] } | null>(null);
  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    void createClient().from("form_leads").select("id, form_name, answers, at:lead_at, lead_at, web, source, page_id")
      .eq("contact_id", contactId).order("lead_at", { ascending: false }).limit(20)
      .then(({ data }) => {
        if (!cancelled && data) setLoaded({ contactId, forms: (data as unknown as Form[]).reverse() });
      });
    return () => {
      cancelled = true;
    };
  }, [contactId, newest]);
  return useMemo(
    () => placeNotes(loaded && loaded.contactId === contactId ? loaded.forms : [], messages, hasOlder),
    [loaded, contactId, messages, hasOlder],
  );
}

/** What the lead filled in, inside the chat but never sent: the customer does not see it. */
export function FormCard({ form, contact }: { form: Form; contact: Contact | null }) {
  const t = useTranslations("AdEvents.filledForm");
  const tNote = useTranslations("Team.note");
  const locale = useLocale();
  // A landing page keeps the name and number on the contact, not among the answers.
  const has = (name: RegExp) => form.answers.some((a) => name.test(a.name));
  const answers = [
    ...(contact?.name && !has(/name/i) ? [{ name: t("name"), value: contact.name }] : []),
    ...(contact?.phone && !has(/phone|whats ?app/i) ? [{ name: t("phone"), value: contact.phone }] : []),
    ...form.answers,
  ];
  return (
    <div className="py-1" data-testid="form-card">
      <div className="w-80 max-w-[86%] overflow-hidden rounded-xl border border-amber-500/40 bg-card text-sm shadow-sm">
        <div className="space-y-1 border-b border-amber-500/40 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            {form.source === "meta" ? <MetaIcon className="size-3.5" /> : form.source === "google" ? <GoogleIcon className="size-3.5" /> : <ClipboardList className="size-3.5" />}
            {t(form.page_id === "landing" ? "landing" : form.source === "google" ? "google" : "meta")}
          </p>
          {form.form_name ? <p className="font-semibold wrap-break-word">{form.form_name}</p> : null}
          <p className="text-xs opacity-80">
            {new Date(form.at).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
          </p>
        </div>
        <div className="p-3 pt-1.5">
          <Answers lead={{ answers, web: form.web }} />
        </div>
        <p className="flex items-center gap-1.5 border-t border-border px-3 py-2 text-xs text-muted-foreground">
          <Lock className="size-3" />
          {tNote("private")}
        </p>
      </div>
    </div>
  );
}
