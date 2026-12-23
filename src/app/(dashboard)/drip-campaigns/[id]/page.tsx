"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { CampaignCheck, type CampaignTab } from "@/components/drip/campaign-check";
import { CampaignMessages, stepReady } from "@/components/drip/campaign-messages";
import { CampaignResults } from "@/components/drip/campaign-results";
import { CampaignRules } from "@/components/drip/campaign-rules";
import { CampaignWho } from "@/components/drip/campaign-who";
import { Hint, Pill } from "@/components/drip/parts";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";
import { campaignGaps, type DripCampaign } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const TABS: CampaignTab[] = ["messages", "who", "rules", "results"];
const STATUS_TONE = { draft: "plain", on: "good", off: "todo" } as const;

export default function DripCampaignPage() {
  const t = useTranslations("Drip.campaign");
  const tPage = useTranslations("Drip.page");
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const canEdit = useCan("send-messages");
  const { setup, failed } = useFollowUpSetup();
  const [campaign, setCampaign] = useState<DripCampaign | null>(null);
  const [tab, setTab] = useState<CampaignTab | "check">("messages");
  // One save after the other, so an older one never lands last.
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const loaded = setup?.campaigns.find((c) => c.id === id);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (loaded) setCampaign((current) => current ?? loaded);
  }, [loaded]);

  if (failed || (setup && !loaded)) {
    return (
      <div className="mx-auto max-w-4xl space-y-3 text-sm text-muted-foreground">
        <p>{t("notFound")}</p>
        <Link href="/drip-campaigns" className="text-primary hover:underline">
          {tPage("title")}
        </Link>
      </div>
    );
  }
  if (!setup || !campaign) return <Loader2 className="mx-auto size-6 animate-spin text-primary" />;

  const incomplete = (c: DripCampaign) => {
    const gaps = campaignGaps(
      c,
      (step) => stepReady(setup.templates, step),
      setup.stages.filter((stage) => stage.kind === "open").map((stage) => stage.id),
    );
    return gaps.messages > 0 || gaps.stages || gaps.days;
  };
  // A campaign that is on keeps running as it was until the change is whole.
  const unsaved = campaign.status === "on" && incomplete(campaign);

  function save(next: DripCampaign): Promise<boolean> {
    const values = {
      name: next.name,
      status: next.status,
      steps: next.steps,
      stage_ids: next.stage_ids,
      include_quiet: next.include_quiet,
      stop_on_stage_change: next.stop_on_stage_change,
      send_days: next.send_days,
      send_from: next.send_from,
      send_to: next.send_to,
      timezone: next.timezone,
      restart_after_days: next.restart_after_days,
    };
    const result = saving.current.then(async () => {
      const { error } = await createClient().from("drip_campaigns").update(values).eq("id", next.id);
      if (error) toast.error(t("saveFailed"));
      return !error;
    });
    saving.current = result;
    return result;
  }

  function change(patch: Partial<DripCampaign>) {
    const next = { ...campaign!, ...patch };
    setCampaign(next);
    if (next.status === "on" && incomplete(next)) return;
    void save(next);
  }

  async function setStatus(status: "on" | "off") {
    // Pausing keeps what is stored; an unfinished change is saved with it.
    if (await save({ ...campaign!, status })) {
      setCampaign((current) => current && { ...current, status });
      toast.success(t(status === "on" ? "turnedOn" : "paused"));
      if (status === "on") setTab("results");
    }
  }

  async function remove() {
    if (!window.confirm(t("deleteConfirm", { name: campaign!.name }))) return;
    await saving.current;
    const { error } = await createClient().from("drip_campaigns").delete().eq("id", campaign!.id);
    if (error) {
      toast.error(t("deleteFailed"));
      return;
    }
    router.push("/drip-campaigns");
  }

  const on = campaign.status === "on";
  const props = { campaign, setup, canEdit, onChange: change };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/drip-campaigns" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ChevronLeft className="size-4" />
        {tPage("title")}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <Input
            aria-label={t("name")}
            defaultValue={campaign.name}
            maxLength={80}
            disabled={!canEdit}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = campaign.name;
              else if (name !== campaign.name) change({ name });
            }}
            className="h-10 max-w-sm text-lg font-semibold md:text-lg"
          />
          <Pill tone={STATUS_TONE[campaign.status]}>{tPage(`status.${campaign.status}`)}</Pill>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            {on ? (
              <Button variant="outline" onClick={() => void setStatus("off")}>
                {t("pause")}
              </Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => void remove()}>
                  {t("delete")}
                </Button>
                <Button onClick={() => setTab("check")}>{t("review")}</Button>
              </>
            )}
          </div>
        )}
      </div>
      {campaign.problem && (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {t("problem", { reason: campaign.problem })}
        </p>
      )}
      <div role="group" aria-label={t("sections")} className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-1">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "h-8 rounded-md px-4 text-sm font-medium text-muted-foreground hover:text-foreground",
              tab === key && "bg-background text-foreground shadow-sm",
            )}
          >
            {t(`tab.${key}`)}
          </button>
        ))}
      </div>
      {unsaved && <Hint>{t("unsaved")}</Hint>}

      {tab === "messages" && <CampaignMessages {...props} />}
      {tab === "who" && <CampaignWho {...props} />}
      {tab === "rules" && <CampaignRules {...props} />}
      {tab === "results" && <CampaignResults campaign={campaign} canEdit={canEdit} />}
      {tab === "check" && (
        <CampaignCheck campaign={campaign} setup={setup} canEdit={canEdit} onFix={setTab} onTurnOn={() => setStatus("on")} />
      )}
    </div>
  );
}
