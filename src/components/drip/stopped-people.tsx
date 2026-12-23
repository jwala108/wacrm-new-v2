"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Box, List, Pill, Row } from "@/components/drip/parts";
import { useAuth } from "@/hooks/use-auth";
import type { OptOutSource } from "@/lib/contacts/opt-out";
import { createClient } from "@/lib/supabase/client";

const SHOWN = 50;

interface Stopped {
  id: string;
  name: string | null;
  phone: string;
  opted_out_source: OptOutSource | null;
}

export function StoppedPeople() {
  const t = useTranslations("Drip.stopped");
  const tSource = useTranslations("Contacts.care.source");
  const { accountId } = useAuth();
  const [data, setData] = useState<{ rows: Stopped[]; total: number } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from("contacts")
      .select("id, name, phone, opted_out_source", { count: "exact" })
      .eq("account_id", accountId)
      .not("opted_out_at", "is", null)
      .order("opted_out_at", { ascending: false })
      .limit(SHOWN)
      .then(({ data: rows, count }) => {
        if (!cancelled && rows) setData({ rows: rows as Stopped[], total: count ?? rows.length });
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return (
    <Box title={t("title")} text={t("text")}>
      {data && data.rows.length > 0 ? (
        <List>
          {data.rows.map((person) => (
            <Row key={person.id}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate text-sm font-semibold text-foreground">{person.name || person.phone}</p>
                <p className="text-sm text-muted-foreground">{tSource(person.opted_out_source ?? "manual")}</p>
              </div>
              <Pill>{t("blocked")}</Pill>
            </Row>
          ))}
        </List>
      ) : (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
      {data && data.total > data.rows.length && (
        <p className="text-sm text-muted-foreground">{t("more", { count: data.total - data.rows.length })}</p>
      )}
    </Box>
  );
}
