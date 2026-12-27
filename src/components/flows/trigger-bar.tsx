"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFlowEditor } from "./flow-editor-state";

export type FlowTrigger = "keyword" | "first_inbound_message" | "manual";

/** When the flow starts: always in sight, above the steps. */
export function TriggerBar() {
  const t = useTranslations("Flows.builder");
  const { state, setState } = useFlowEditor();
  const keywords = Array.isArray(state.trigger_config.keywords)
    ? (state.trigger_config.keywords as string[])
    : [];
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-foreground">{t("triggerTitle")}</span>
      <TriggerFields
      type={state.trigger_type}
      keywords={keywords}
      onChange={(trigger_type, words) =>
        setState((s) => ({
          ...s,
          trigger_type,
          trigger_config:
            trigger_type === "keyword" ? { ...s.trigger_config, keywords: words } : {},
        }))
      }
    />
    </div>
  );
}

export function TriggerFields({
  type,
  keywords,
  onChange,
}: {
  type: FlowTrigger;
  keywords: string[];
  onChange: (type: FlowTrigger, keywords: string[]) => void;
}) {
  const t = useTranslations("Flows.builder");
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select
        value={type === "manual" ? null : type}
        onValueChange={(v) => v && onChange(v as FlowTrigger, keywords)}
      >
        <SelectTrigger aria-label={t("triggerTitle")} className="bg-card">
          <SelectValue placeholder={t("pickTrigger")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="keyword">{t("triggerKeywordTitle")}</SelectItem>
          <SelectItem value="first_inbound_message">{t("triggerFirstInboundTitle")}</SelectItem>
        </SelectContent>
      </Select>
      {type === "keyword" && (
        <KeywordsInput
          // Undo changes the words from outside.
          key={keywords.join()}
          keywords={keywords}
          onChange={(words) => onChange("keyword", words)}
        />
      )}
    </div>
  );
}

/**
 * Keeps what is typed until the field is left: cleaning up on every key
 * would eat the comma one needs for the next word (issue #234).
 */
function KeywordsInput({
  keywords,
  onChange,
}: {
  keywords: string[];
  onChange: (keywords: string[]) => void;
}) {
  const t = useTranslations("Flows.builder");
  const [draft, setDraft] = useState(keywords.join(", "));

  function commit() {
    const words = draft
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    setDraft(words.join(", "));
    if (words.join() !== keywords.join()) onChange(words);
  }

  return (
    <Input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      aria-label={t("keywordsLabel")}
      placeholder={t("keywordsPlaceholder")}
      className="w-full min-w-0 bg-card sm:w-72"
    />
  );
}
