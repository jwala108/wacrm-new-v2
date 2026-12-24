"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { Box, Hint, Pick, Pill } from "@/components/drip/parts";
import { BlankFields, MessagePreview, TemplatePick, TemplateWarning } from "@/components/drip/template-message";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { emptyBlanks, findTemplate, templateProblem } from "@/lib/drip/message";
import { MAX_STEPS, WAIT_DAYS, type DripCampaign, type DripStep } from "@/lib/drip/types";
import { cn } from "@/lib/utils";

export interface TabProps {
  campaign: DripCampaign;
  setup: FollowUpSetup;
  canEdit: boolean;
  onChange: (patch: Partial<DripCampaign>) => void;
}

/** True when this message can go out as it is. */
export function stepReady(templates: FollowUpSetup["templates"], step: DripStep): boolean {
  const template = findTemplate(templates, step.message);
  return Boolean(template && step.message && !templateProblem(template) && emptyBlanks(template, step.message).length === 0);
}

export function CampaignMessages({ campaign, setup, canEdit, onChange }: TabProps) {
  const t = useTranslations("Drip.messages");
  const { templates, customFields } = setup;
  const { steps } = campaign;
  const [picked, setPicked] = useState(0);
  const shown = Math.min(picked, steps.length - 1);
  const step = steps[shown];
  const template = step && findTemplate(templates, step.message);
  const days = steps.reduce((sum, s) => sum + s.wait_days, 0);

  const edit = (i: number, patch: Partial<DripStep>) =>
    onChange({ steps: steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });

  return (
    <div className="flex flex-wrap items-start gap-5">
      <Box title={t("title")} text={t("text")} className="min-w-0 flex-1 basis-[26rem]">
        {steps.map((s, i) => {
          const n = i + 1;
          return (
            <div
              key={i}
              data-testid={`step-${n}`}
              className={cn("flex gap-3 rounded-xl border bg-background p-3.5", i === shown ? "border-primary" : "border-border")}
            >
              <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                {n}
              </span>
              <div className="min-w-0 flex-1 space-y-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span>{t(i === 0 ? "firstWait" : "nextWait")}</span>
                  <Pick
                    aria-label={t("waitFor", { n })}
                    disabled={!canEdit}
                    value={s.wait_days}
                    onChange={(e) => edit(i, { wait_days: Number(e.target.value) })}
                  >
                    {[...new Set([...WAIT_DAYS, s.wait_days])].sort((a, b) => a - b).map((count) => (
                      <option key={count} value={count}>
                        {t("days", { count })}
                      </option>
                    ))}
                  </Pick>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span>{t("send")}</span>
                  <TemplatePick
                    aria-label={t("templateFor", { n })}
                    className="min-w-0 flex-1 basis-40"
                    disabled={!canEdit}
                    templates={templates}
                    message={s.message}
                    onChange={(message) => {
                      setPicked(i);
                      edit(i, { message });
                    }}
                  />
                  {stepReady(templates, s) ? (
                    <Pill tone="good">{t("approved")}</Pill>
                  ) : (
                    <Pill tone="todo">{t(s.message ? "needsWork" : "needsTemplate")}</Pill>
                  )}
                </div>
                <TemplateWarning templates={templates} message={s.message} />
                <div className="flex justify-between">
                  <button type="button" className="text-primary hover:underline" onClick={() => setPicked(i)}>
                    {t("look")}
                  </button>
                  {canEdit && steps.length > 1 && (
                    <button
                      type="button"
                      aria-label={t("removeFor", { n })}
                      className="text-primary hover:underline"
                      onClick={() => {
                        setPicked(0);
                        onChange({ steps: steps.filter((_, k) => k !== i) });
                      }}
                    >
                      {t("remove")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {canEdit && steps.length < MAX_STEPS && (
          <button
            type="button"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 text-sm font-semibold text-primary hover:bg-primary/5"
            onClick={() => {
              setPicked(steps.length);
              onChange({ steps: [...steps, { wait_days: 7, message: null }] });
            }}
          >
            <Plus className="size-4" />
            {t("add")}
          </button>
        )}
        <p className="text-sm text-muted-foreground">{t("total", { days, max: MAX_STEPS })}</p>
      </Box>

      <Box title={t("preview", { n: shown + 1 })} className="w-full sm:w-72">
        {step?.message && template ? (
          <>
            <MessagePreview template={template} message={step.message} context={{ contact: { name: t("sampleName"), phone: "" } }} />
            <BlankFields
              key={shown}
              template={template}
              message={step.message}
              customFields={customFields}
              disabled={!canEdit}
              onChange={(message) => edit(shown, { message })}
            />
            {emptyBlanks(template, step.message).length > 0 && <Hint>{t("fillFirst")}</Hint>}
          </>
        ) : (
          <p className="rounded-lg bg-[#0b141a] p-4 text-sm text-white/70">{t("noPreview")}</p>
        )}
        <p className="text-sm text-muted-foreground">
          {t("whereTemplates")}{" "}
          <Link href="/settings?tab=templates" className="text-primary hover:underline">
            {t("openTemplates")}
          </Link>
        </p>
      </Box>
    </div>
  );
}
