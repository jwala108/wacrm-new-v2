"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { createClient } from "@/lib/supabase/client";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact } from "@/types";

type Lead = Pick<Contact, "id" | "name" | "phone" | "wa_username">;

const SHOWN = 6;

/** Type a name or a number and pick the lead. */
export function LeadPick({ id, lead, onPick }: { id: string; lead: Lead | null; onPick: (lead: Lead | null) => void }) {
  const t = useTranslations("Tasks.lead");
  const { accountId } = useAuth();
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Lead[] | null>(null);

  useEffect(() => {
    if (!accountId || lead) return;
    let current = true;
    const timer = setTimeout(async () => {
      let query = createClient()
        .from("contacts")
        .select("id, name, phone, wa_username")
        .eq("account_id", accountId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(SHOWN);
      const filter = contactSearchFilter(search);
      if (filter) query = query.or(filter);
      const { data } = await query;
      if (current) setFound((data as Lead[] | null) ?? []);
    }, search ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [accountId, lead, search]);

  if (lead) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 py-1 pr-1 pl-3 text-sm">
        <span className="min-w-0 truncate">{lead.name || contactHandle(lead)}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t("change")} onClick={() => onPick(null)}>
          <X className="size-4" />
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("search")} autoComplete="off" autoFocus />
      <ul className="max-h-48 overflow-y-auto rounded-lg border border-border">
        {found?.map((person) => (
          <li key={person.id}>
            <button
              type="button"
              onClick={() => onPick(person)}
              className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <span className="min-w-0 truncate">{person.name || contactHandle(person)}</span>
              {person.name && <span className="shrink-0 text-xs text-muted-foreground">{person.phone}</span>}
            </button>
          </li>
        ))}
        {found?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t("none")}</li>}
      </ul>
    </div>
  );
}
