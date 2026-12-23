"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Box, Hint } from "@/components/drip/parts";
import { BlankFields, MessagePreview, TemplatePick, TemplateWarning } from "@/components/drip/template-message";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/use-auth";
import { emptyBlanks, findTemplate, templateProblem, type DripMessage } from "@/lib/drip/message";
import { createClient } from "@/lib/supabase/client";

/** The message that goes on a day a customer names. */
export function DayMessage({
  setup,
  canEdit,
  onSaved,
}: {
  setup: FollowUpSetup;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations("Drip.dayMessage");
  const tMessages = useTranslations("Drip.messages");
  const { accountId } = useAuth();
  const { settings, templates, customFields, hours } = setup;
  const [message, setMessage] = useState<DripMessage | null>(settings?.message ?? null);
  const [enabled, setEnabled] = useState(settings?.enabled ?? false);
  const template = findTemplate(templates, message);
  const ready =
    template !== undefined && message !== null && !templateProblem(template) && emptyBlanks(template, message).length === 0;

  async function save(next: { message?: DripMessage; enabled?: boolean }) {
    const before = { message, enabled };
    const values = { ...before, ...next };
    if (next.message) {
      const chosen = findTemplate(templates, next.message);
      // An unfinished message must not go to customers.
      if (!chosen || emptyBlanks(chosen, next.message).length > 0) values.enabled = false;
    }
    setMessage(values.message);
    setEnabled(values.enabled);
    const { error } = await createClient()
      .from("follow_up_settings")
      .upsert({ account_id: accountId, ...values, timezone: hours.timezone }, { onConflict: "account_id" });
    if (error) {
      setMessage(before.message);
      setEnabled(before.enabled);
      toast.error(t("saveFailed"));
      return;
    }
    onSaved();
  }

  return (
    <Box
      title={t("title")}
      text={t("text")}
      aside={
        <>
          <TemplatePick
            aria-label={t("template")}
            className="w-52"
            templates={templates}
            message={message}
            disabled={!canEdit}
            onChange={(next) => void save({ message: next })}
          />
          <Switch
            aria-label={t("title")}
            checked={enabled}
            disabled={!canEdit || (!enabled && !ready)}
            onCheckedChange={(on) => void save({ enabled: on })}
          />
        </>
      }
    >
      {template && message ? (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <MessagePreview
            template={template}
            message={message}
            context={{ contact: { name: t("sampleName"), phone: "" }, followUpDate: t("sampleDate") }}
          />
          <div className="space-y-3">
            <BlankFields
              template={template}
              message={message}
              customFields={customFields}
              withDate
              disabled={!canEdit}
              onChange={(next) => void save({ message: next })}
            />
            {emptyBlanks(template, message).length > 0 && <Hint>{tMessages("fillFirst")}</Hint>}
          </div>
        </div>
      ) : (
        <Hint>{t("chooseFirst")}</Hint>
      )}
      {enabled && <TemplateWarning templates={templates} message={message} />}
    </Box>
  );
}
