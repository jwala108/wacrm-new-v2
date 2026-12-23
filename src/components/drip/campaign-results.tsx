"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import type { TabProps } from "@/components/drip/campaign-messages";
import { Box, Chip, List, Pill, Row } from "@/components/drip/parts";
import { Button } from "@/components/ui/button";
import type { Enrollment } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";

const SHOWN = 100;
const FILTERS = ["all", "waiting", "replied", "ended"] as const;
const TONE = { waiting: "plain", replied: "good", ended: "plain" } as const;

interface StepResult {
  step: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
}

export function CampaignResults({ campaign, canEdit }: Pick<TabProps, "campaign" | "canEdit">) {
  const t = useTranslations("Drip.results");
  const locale = useLocale();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [people, setPeople] = useState<{ rows: Enrollment[]; total: number } | null>(null);
  const [results, setResults] = useState<StepResult[]>([]);

  const load = useCallback(async () => {
    const supabase = createClient();
    let query = supabase
      .from("drip_enrollments")
      .select("*, contact:contacts(id, name, phone)", { count: "exact" })
      .eq("campaign_id", campaign.id)
      .order("started_at", { ascending: false })
      .limit(SHOWN);
    if (filter !== "all") query = query.eq("status", filter);
    const [list, steps] = await Promise.all([query, supabase.rpc("drip_step_results", { p_campaign_id: campaign.id })]);
    if (list.error || steps.error) {
      toast.error(t("loadFailed"));
      return;
    }
    setPeople({ rows: list.data as Enrollment[], total: list.count ?? list.data.length });
    setResults((steps.data ?? []) as StepResult[]);
  }, [campaign.id, filter, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const supabase = createClient();
    const channel = supabase
      .channel(`drip-enrollments:${campaign.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "drip_enrollments", filter: `campaign_id=eq.${campaign.id}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [campaign.id, load]);

  async function takeOut(id: string) {
    const { error } = await createClient().rpc("take_out_of_drip", { p_enrollment_id: id });
    if (error) toast.error(t("takeOutFailed"));
    void load();
  }

  const note = (person: Enrollment) => {
    if (person.status === "replied") return t("note.replied", { n: person.step });
    if (person.status === "ended") return t(`note.${person.end_reason ?? "no_reply"}`);
    const when = new Date(person.next_at).toLocaleString(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone: campaign.timezone,
    });
    if (campaign.status !== "on") return t("note.paused", { n: person.step });
    if (person.retries > 0 && person.step === 0) return t("note.retry", { n: 1, when });
    if (person.step >= campaign.steps.length) return t("note.last", { when });
    return person.step === 0
      ? t("note.first", { when })
      : t("note.next", { n: person.step, next: person.step + 1, when });
  };

  return (
    <div className="space-y-5">
      <Box title={t("people")}>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((key) => (
            <Chip key={key} pressed={filter === key} onClick={() => setFilter(key)}>
              {t(`filter.${key}`)}
            </Chip>
          ))}
        </div>
        {people === null ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : people.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("nobody")}</p>
        ) : (
          <List>
            {people.rows.map((person) => {
              const name = person.contact?.name || person.contact?.phone || "";
              return (
                <Row key={person.id}>
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                    <p className="text-sm text-muted-foreground">{note(person)}</p>
                  </div>
                  <Pill tone={TONE[person.status]}>{t(`filter.${person.status}`)}</Pill>
                  {canEdit && person.status === "waiting" && (
                    <Button variant="outline" aria-label={t("takeOutFor", { name })} onClick={() => void takeOut(person.id)}>
                      {t("takeOut")}
                    </Button>
                  )}
                </Row>
              );
            })}
          </List>
        )}
        {people && people.total > people.rows.length && (
          <p className="text-sm text-muted-foreground">{t("more", { count: people.total - people.rows.length })}</p>
        )}
      </Box>

      <Box title={t("which")} text={t("whichText")}>
        {results.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("nothingSent")}</p>
        ) : (
          <List>
            {results.map((row) => (
              <Row key={row.step} className="gap-x-6 text-sm">
                <strong className="flex-1 basis-28 font-semibold">{t("message", { n: row.step })}</strong>
                <span>{t("sent", { count: row.sent })}</span>
                <span>{t("delivered", { count: row.delivered })}</span>
                <span>{t("read", { count: row.read })}</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-300">{t("replied", { count: row.replied })}</span>
              </Row>
            ))}
          </List>
        )}
      </Box>
    </div>
  );
}
