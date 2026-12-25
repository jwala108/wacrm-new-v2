"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { officeHours, type DripCampaign, type FollowUpSettings, type OfficeHours } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";
import type { CustomField, LeadStage, MessageTemplate } from "@/types";

export interface FollowUpSetup {
  campaigns: DripCampaign[];
  settings: FollowUpSettings | null;
  templates: MessageTemplate[];
  customFields: CustomField[];
  stages: LeadStage[];
  hours: OfficeHours;
}

/** Everything the drip pages and the follow-up form need to know. */
export function useFollowUpSetup() {
  const { accountId } = useAuth();
  const [setup, setSetup] = useState<FollowUpSetup | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [campaigns, settings, templates, customFields, stages, account] = await Promise.all([
      supabase.from("drip_campaigns").select("*").eq("account_id", accountId).order("created_at"),
      supabase.from("follow_up_settings").select("*").eq("account_id", accountId).maybeSingle(),
      supabase.from("message_templates").select("*").eq("account_id", accountId).order("name"),
      supabase.from("custom_fields").select("*").order("field_name"),
      supabase.from("lead_stages").select("*").eq("account_id", accountId).order("position"),
      supabase.from("accounts").select("office_hours").eq("id", accountId).maybeSingle(),
    ]);
    if (campaigns.error || settings.error || templates.error || stages.error || account.error) {
      setFailed(true);
      return;
    }
    const rows = campaigns.data as DripCampaign[];
    const saved = settings.data as FollowUpSettings | null;
    setFailed(false);
    setSetup({
      campaigns: rows,
      settings: saved,
      templates: templates.data as MessageTemplate[],
      customFields: (customFields.data ?? []) as CustomField[],
      stages: stages.data as LeadStage[],
      hours: officeHours(rows, saved, account.data?.office_hours ?? null),
    });
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return { setup, failed, reload: load };
}
