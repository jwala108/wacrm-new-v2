"use client";

/** Fields every step form is made of. */

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { useFlowEditor } from "../flow-editor-state";
import { truncate } from "../shared";

export function TextRow({
  label,
  value,
  onChange,
  rows = 1,
  placeholder,
  maxLength,
  answersBefore,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  maxLength?: number;
  /** This step: offers the answers given before it to put into the text. */
  answersBefore?: string;
}) {
  const t = useTranslations("Flows.builder.form");
  const { steps } = useFlowEditor();
  const questions = steps
    .slice(0, Math.max(0, steps.findIndex((n) => n.node_key === answersBefore)))
    .filter((n) => n.node_type === "collect_input" && n.config.var_key);
  const Field = rows > 1 ? Textarea : Input;
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
        <Field
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows > 1 ? rows : undefined}
          placeholder={placeholder}
          maxLength={maxLength}
          className="bg-muted"
        />
      </label>
      {questions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {t("insertAnswer")}
          {questions.map((q) => (
            <button
              key={q.node_key}
              type="button"
              title={String(q.config.prompt_text ?? "")}
              onClick={() =>
                onChange(`${value}${value && !/\s$/.test(value) ? " " : ""}{{vars.${q.config.var_key}}}`)
              }
              className="rounded-md border border-border px-1.5 py-0.5 text-foreground transition-colors hover:bg-muted"
            >
              {truncate(String(q.config.prompt_text || q.config.var_key), 28)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SelectRow({
  label,
  value,
  options,
  onChange,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  options: { value: string; label: ReactNode }[];
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <Select value={value || null} onValueChange={(v) => onChange(String(v ?? ""))}>
        <SelectTrigger aria-label={label} className="w-full bg-muted">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function NextNodeRow({
  value,
  currentKey,
  onChange,
  label,
}: {
  value: string;
  currentKey: string;
  onChange: (v: string) => void;
  label: string;
}) {
  const t = useTranslations("Flows.builder.form");
  return (
    <div>
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <StepSelect value={value} excludeKey={currentKey} onChange={onChange} label={label} placeholder={t("pickNextNode")} />
    </div>
  );
}

/** Pick a step by its number and words. */
export function StepSelect({
  value,
  excludeKey,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  excludeKey: string;
  onChange: (v: string) => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  const t = useTranslations("Flows.builder.form");
  const { steps, stepName } = useFlowEditor();
  return (
    <Select value={value || null} onValueChange={(v) => onChange(v === "__none__" ? "" : String(v ?? ""))}>
      <SelectTrigger aria-label={label} className={cn("w-full min-w-0 bg-muted", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">{t("none")}</SelectItem>
        {steps
          .filter((n) => n.node_key !== excludeKey && n.node_type !== "start")
          .map((n) => (
            <SelectItem key={n.node_key} value={n.node_key}>
              {stepName(n.node_key)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}
