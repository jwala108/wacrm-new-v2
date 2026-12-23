"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { stepReady } from "@/components/drip/campaign-messages";
import { clockText, dayName } from "@/components/drip/campaign-rules";
import { Box, List, Pill, Row } from "@/components/drip/parts";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { campaignGaps, type DripCampaign } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";

export type CampaignTab = "messages" | "who" | "rules" | "results";

export function CampaignCheck({
  campaign,
  setup,
  canEdit,
  onFix,
  onTurnOn,
}: {
  campaign: DripCampaign;
  setup: FollowUpSetup;
  canEdit: boolean;
  onFix: (tab: CampaignTab) => void;
  onTurnOn: () => Promise<void>;
}) {
  const t = useTranslations("Drip.check");
  const locale = useLocale();
  const [startCount, setStartCount] = useState<number | null>(null);
  const [turning, setTurning] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const open = setup.stages.filter((stage) => stage.kind === "open");
  const gaps = campaignGaps(campaign, (step) => stepReady(setup.templates, step), open.map((stage) => stage.id));
  const blocked = gaps.messages > 0 || gaps.stages || gaps.days;
  const on = campaign.status === "on";

  useEffect(() => {
    let cancelled = false;
    void createClient()
      .rpc("drip_start_count", { p_campaign_id: campaign.id })
      .then(({ data }) => {
        if (!cancelled) setStartCount(Number(data ?? 0));
      });
    return () => {
      cancelled = true;
    };
  }, [campaign.id]);

  async function sendTest(e: React.FormEvent) {
    e.preventDefault();
    setTesting(true);
    const res = await fetch("/api/drip/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaign_id: campaign.id, phone }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { error?: string; sent?: number } | null;
    setTesting(false);
    if (!res?.ok) {
      toast.error(json?.error ?? t("testFailed"));
      return;
    }
    toast.success(t("testSent", { count: json?.sent ?? 0 }));
    setPhone(null);
  }

  const rows: { key: string; title: string; text: string; todo?: boolean; tab?: CampaignTab }[] = [
    {
      key: "messages",
      title: t("messages"),
      text: gaps.messages ? t("messagesTodo", { count: gaps.messages }) : t("messagesReady", { count: campaign.steps.length }),
      todo: gaps.messages > 0,
      tab: "messages",
    },
    {
      key: "who",
      title: t("who"),
      text: gaps.stages
        ? t("whoTodo")
        : t("whoReady", { stages: open.filter((s) => campaign.stage_ids.includes(s.id)).map((s) => s.name).join(", ") }),
      todo: gaps.stages,
      tab: "who",
    },
    {
      key: "hours",
      title: t("hours"),
      text: gaps.days
        ? t("hoursTodo")
        : t("hoursReady", {
            days: [1, 2, 3, 4, 5, 6, 0].filter((d) => campaign.send_days.includes(d)).map((d) => dayName(d, locale)).join(", "),
            from: clockText(campaign.send_from, locale),
            to: clockText(campaign.send_to, locale),
          }),
      todo: gaps.days,
      tab: "rules",
    },
  ];
  if (!on && !blocked && startCount !== null) {
    rows.push({ key: "start", title: t("start"), text: startCount ? t("startSome", { count: startCount }) : t("startNobody") });
  }

  return (
    <Box title={t("title")} text={t(on ? "isOn" : blocked ? "finish" : "ready")}>
      <List>
        {rows.map((row) => (
          <Row key={row.key}>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-semibold text-foreground">{row.title}</p>
              <p className="text-sm text-muted-foreground">{row.text}</p>
            </div>
            <Pill tone={row.todo ? "todo" : "good"}>{t(row.todo ? "todoPill" : "readyPill")}</Pill>
            {row.todo && row.tab && (
              <Button variant="outline" aria-label={t("fixFor", { title: row.title })} onClick={() => onFix(row.tab!)}>
                {t("fix")}
              </Button>
            )}
          </Row>
        ))}
      </List>
      <p className="text-sm text-muted-foreground">{t("cost")}</p>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {phone === null ? (
            <Button variant="outline" disabled={gaps.messages > 0} onClick={() => setPhone("")}>
              {t("test")}
            </Button>
          ) : (
            <form onSubmit={(e) => void sendTest(e)} className="flex flex-wrap items-center gap-2">
              <Input
                type="tel"
                aria-label={t("testPhone")}
                placeholder={t("testPhone")}
                value={phone}
                autoFocus
                required
                onChange={(e) => setPhone(e.target.value)}
                className="w-60"
              />
              <Button type="submit" variant="outline" disabled={testing}>
                {testing && <Loader2 className="animate-spin" />}
                {t("testSend")}
              </Button>
            </form>
          )}
          {!on && (
            <Button
              disabled={blocked || turning}
              onClick={() => {
                setTurning(true);
                void onTurnOn().finally(() => setTurning(false));
              }}
            >
              {turning && <Loader2 className="animate-spin" />}
              {t("turnOn")}
            </Button>
          )}
        </div>
      )}
    </Box>
  );
}
