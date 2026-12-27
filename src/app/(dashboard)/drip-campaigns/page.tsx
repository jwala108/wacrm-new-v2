"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlarmClock, AlertTriangle, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { CampaignTabs } from "@/components/broadcasts/campaign-tabs";
import { DayMessage } from "@/components/drip/day-message";
import { Pill } from "@/components/drip/parts";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { GatedButton } from "@/components/ui/gated-button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useFeature } from "@/hooks/use-view";
import { STEP_WAITS, type DripCampaign } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";

/** The check runs each minute; this long without one means it stands still. */
const STANDSTILL_MS = 10 * 60_000;

const STATUS_TONE = { draft: "plain", on: "good", off: "todo" } as const;

export default function DripCampaignsPage() {
  const t = useTranslations("Drip.page");
  const tGate = useTranslations("GatedButton");
  const router = useRouter();
  const { accountId } = useAuth();
  const canEdit = useCan("campaigns");
  // The page stays while either of the two is there.
  const drip = useFeature("drip");
  const dateMessages = useFeature("date_messages");
  const { setup, failed, reload } = useFollowUpSetup();
  const [creating, setCreating] = useState(false);
  const [standsStill, setStandsStill] = useState(false);

  const running = Boolean(setup?.settings?.enabled || setup?.campaigns.some((c) => c.status === "on"));
  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    void createClient()
      .rpc("follow_ups_last_check")
      .then(({ data, error }) => {
        if (cancelled || error) return;
        setStandsStill(!data || Date.now() - Date.parse(data as string) > STANDSTILL_MS);
      });
    return () => {
      cancelled = true;
    };
  }, [running]);

  async function create() {
    if (!setup) return;
    setCreating(true);
    const { data, error } = await createClient()
      .from("drip_campaigns")
      .insert({
        account_id: accountId,
        name: t("newName"),
        steps: STEP_WAITS.map((wait_days) => ({ wait_days, message: null })),
        stage_ids: setup.stages.filter((stage) => stage.kind === "open").map((stage) => stage.id),
        timezone: setup.hours.timezone,
        send_days: setup.hours.send_days,
        send_from: setup.hours.from,
        send_to: setup.hours.to,
      })
      .select("id")
      .single();
    if (error) {
      setCreating(false);
      toast.error(t("createFailed"));
      return;
    }
    router.push(`/drip-campaigns/${data.id}`);
  }

  const summary = (campaign: DripCampaign) => {
    const names = setup!.stages.filter((stage) => campaign.stage_ids.includes(stage.id)).map((stage) => stage.name);
    const text = t("summary", {
      messages: campaign.steps.length,
      days: campaign.steps.reduce((sum, step) => sum + step.wait_days, 0),
    });
    return names.length > 0 ? `${text}, ${t("for", { stages: names.join(", ") })}` : text;
  };

  return (
    <>
      <CampaignTabs>
        {drip && <GatedButton canAct={canEdit} gateReason={tGate("reasons.sendMessages")} disabled={!setup || creating} onClick={() => void create()}>
          {creating ? <Loader2 className="animate-spin" /> : <Plus />}
          {t("new")}
        </GatedButton>}
      </CampaignTabs>
      <div className="mx-auto max-w-4xl space-y-5">
        {drip && <p className="text-sm text-muted-foreground">{t("text")}</p>}

      {standsStill && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {t("standsStill")}
        </p>
      )}

      {failed ? (
        <p className="text-sm text-destructive">{t("loadFailed")}</p>
      ) : !setup ? (
        <Loader2 className="mx-auto size-6 animate-spin text-primary" />
      ) : (
        <>
          {drip && setup.campaigns.length === 0 && (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t("none")}</p>
          )}
          {drip && setup.campaigns.map((campaign) => (
            <Link
              key={campaign.id}
              href={`/drip-campaigns/${campaign.id}`}
              className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-5 hover:border-primary/60"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden>
                <AlarmClock className="size-5" />
              </span>
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate font-semibold text-foreground">{campaign.name}</span>
                <span className="block text-sm text-muted-foreground">{summary(campaign)}</span>
                {campaign.problem && <span className="block text-sm text-destructive">{t("notSending")}</span>}
              </span>
              <Pill tone={STATUS_TONE[campaign.status]}>{t(`status.${campaign.status}`)}</Pill>
            </Link>
          ))}
          {dateMessages && <DayMessage setup={setup} canEdit={canEdit} onSaved={reload} />}
          <p className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link href="/tasks?tab=needs-you" className="text-primary hover:underline">{t("needsYou")}</Link>
            <Link href="/contacts?show=stopped" className="text-primary hover:underline">{t("stopped")}</Link>
          </p>
        </>
      )}
      </div>
    </>
  );
}
