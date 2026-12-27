"use client";

import { useTranslations } from "next-intl";

import { Hint, Pick } from "@/components/drip/parts";
import { useBlankLabel } from "@/components/templates/template-words";
import { Input } from "@/components/ui/input";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import {
  findTemplate,
  messageFor,
  templateProblem,
  variableValue,
  type DripMessage,
  type DripVariable,
  type FillContext,
} from "@/lib/drip/message";
import { extractTemplateVariables } from "@/lib/whatsapp/template-validators";
import type { MessageTemplate } from "@/types";

/** Select of the account's templates. Ones that cannot go out by themselves
 *  are listed, with the reason, but cannot be chosen. */
export function TemplatePick({
  templates,
  message,
  onChange,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  templates: MessageTemplate[];
  message: DripMessage | null;
  onChange: (message: DripMessage) => void;
  disabled?: boolean;
  className?: string;
  "aria-label": string;
}) {
  const t = useTranslations("Drip.template");
  const chosen = findTemplate(templates, message);
  const sameName = (template: MessageTemplate) => templates.filter((o) => o.name === template.name).length > 1;
  return (
    <Pick
      aria-label={ariaLabel}
      className={className}
      disabled={disabled}
      value={chosen?.id ?? ""}
      onChange={(e) => {
        const template = templates.find((o) => o.id === e.target.value);
        if (template) onChange(messageFor(template));
      }}
    >
      <option value="" disabled>
        {t("choose")}
      </option>
      {templates.map((template) => {
        const problem = templateProblem(template);
        const name = sameName(template) ? `${template.name} (${template.language})` : template.name;
        return (
          <option key={template.id} value={template.id} disabled={problem !== null}>
            {problem ? `${name}: ${t(`problem.${problem}`)}` : name}
          </option>
        );
      })}
    </Pick>
  );
}

/** One field per blank in the template. */
export function BlankFields({
  template,
  message,
  customFields,
  questions = [],
  withDate,
  disabled,
  onChange,
}: {
  template: MessageTemplate;
  message: DripMessage;
  customFields: FollowUpSetup["customFields"];
  /** Of a lead form: its answers can fill a blank too. */
  questions?: { key: string; label: string }[];
  /** Offer the follow-up day, which only a message for a day has. */
  withDate?: boolean;
  disabled?: boolean;
  onChange: (message: DripMessage) => void;
}) {
  const t = useTranslations("Drip.template");
  const blankLabel = useBlankLabel();
  const blanks = extractTemplateVariables(template.body_text);
  const set = (key: string, variable: DripVariable) =>
    onChange({ ...message, variables: { ...message.variables, [key]: variable } });

  return blanks.map((key) => {
    const variable = message.variables[key] ?? { type: "static", value: "" };
    const label = blanks.length > 1 ? t("fillWithNamed", { blank: blankLabel(template, key) }) : t("fillWith");
    return (
      <div key={key} className="space-y-1.5">
        <label className="block space-y-1.5 text-sm">
          <span>{label}</span>
          <Pick
            className="w-full"
            disabled={disabled}
            value={variable.type === "static" || variable.type === "follow_up_date" ? variable.type : `${variable.type}:${variable.value}`}
            onChange={(e) => {
              // A question may have a colon of its own.
              const [type, ...value] = e.target.value.split(":");
              set(key, { type: type as DripVariable["type"], value: value.join(":") });
            }}
          >
            <option value="field:name">{t("name")}</option>
            <option value="field:company">{t("company")}</option>
            {withDate && <option value="follow_up_date">{t("date")}</option>}
            {customFields.map((field) => (
              <option key={field.id} value={`custom_field:${field.id}`}>
                {field.field_name}
              </option>
            ))}
            {questions.map((question) => (
              <option key={question.key} value={`answer:${question.key}`}>
                {t("answer", { question: question.label })}
              </option>
            ))}
            <option value="static">{t("sameText")}</option>
          </Pick>
        </label>
        {variable.type === "static" && (
          <Input
            aria-label={t("textFor", { blank: blankLabel(template, key) })}
            defaultValue={variable.value}
            disabled={disabled}
            maxLength={200}
            placeholder={t("textPlaceholder")}
            onBlur={(e) => e.target.value !== variable.value && set(key, { type: "static", value: e.target.value })}
          />
        )}
      </div>
    );
  });
}

/** The message as the customer sees it. */
export function MessagePreview({
  template,
  message,
  context,
}: {
  template: MessageTemplate;
  message: DripMessage;
  context: FillContext;
}) {
  const text = extractTemplateVariables(template.body_text).reduce(
    (body, key) => body.replaceAll(`{{${key}}}`, variableValue(message.variables[key], context) || `{{${key}}}`),
    template.body_text,
  );
  return (
    <div className="overflow-hidden rounded-lg bg-[#202c33] text-sm text-white" data-testid="message-preview">
      <div className="space-y-1 px-3 py-2.5">
        {template.header_type === "text" && template.header_content && (
          <p className="font-semibold">{template.header_content}</p>
        )}
        {template.header_type && template.header_type !== "text" && (
          <p className="text-xs text-white/60">[{template.header_type}]</p>
        )}
        <p className="whitespace-pre-wrap break-words">{text}</p>
        {template.footer_text && <p className="text-xs text-white/60">{template.footer_text}</p>}
      </div>
      {template.buttons?.map((button, i) => (
        <p key={i} className="border-t border-white/15 px-3 py-2 text-center font-medium text-sky-300">
          {button.type === "COPY_CODE" ? button.example : button.text}
        </p>
      ))}
    </div>
  );
}

/** Says so when a chosen template can no longer be sent. */
export function TemplateWarning({ templates, message }: { templates: MessageTemplate[]; message: DripMessage | null }) {
  const t = useTranslations("Drip.template");
  if (!message) return null;
  const template = findTemplate(templates, message);
  const problem = template ? templateProblem(template) : "gone";
  return problem ? <Hint>{t("stopped", { name: message.template, reason: t(`problem.${problem}`) })}</Hint> : null;
}
