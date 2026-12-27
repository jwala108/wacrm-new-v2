"use client";

import type { ReactNode } from "react";
import { ClipboardList, Copy, ExternalLink, FileText, Phone, Play, Reply } from "lucide-react";
import { useTranslations } from "next-intl";

import type { TemplatePayload } from "@/lib/whatsapp/template-validators";
import type { TemplateButton } from "@/types";

const ICONS: Record<TemplateButton["type"], typeof Copy> = {
  QUICK_REPLY: Reply,
  URL: ExternalLink,
  PHONE_NUMBER: Phone,
  COPY_CODE: Copy,
  FLOW: ClipboardList,
  OTHER: Reply,
};

/** *bold*, _italic_ and ~struck~, with the blanks filled in and marked. */
function rich(text: string, examples: string[]): ReactNode[] {
  return text.split(/(\{\{\d+\}\}|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g).map((part, i) => {
    const blank = /^\{\{(\d+)\}\}$/.exec(part);
    if (blank) {
      return (
        <mark key={i} className="rounded bg-black/10 px-0.5 text-inherit">
          {examples[Number(blank[1]) - 1]?.trim() || "…"}
        </mark>
      );
    }
    const inner = part.slice(1, -1);
    if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) return <b key={i}>{rich(inner, examples)}</b>;
    if (part.length > 2 && part.startsWith("_") && part.endsWith("_")) return <i key={i}>{rich(inner, examples)}</i>;
    if (part.length > 2 && part.startsWith("~") && part.endsWith("~")) return <s key={i}>{rich(inner, examples)}</s>;
    return part;
  });
}

/** The message on the customer's phone. WhatsApp's own colours, in dark mode too. */
export function TemplatePreview({ template }: { template: TemplatePayload }) {
  const t = useTranslations("Settings.templates.preview");
  const { header_type: header, buttons = [] } = template;
  const examples = template.sample_values?.body ?? [];
  return (
    <div className="min-h-44 rounded-2xl bg-[#e9e1d8] p-4 text-[#111b21]" data-testid="template-preview">
      <div className="max-w-72 overflow-hidden rounded-xl rounded-tl-sm bg-white shadow-sm">
        {header === "image" && template.header_media_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={template.header_media_url} alt={t("photo")} className="max-h-44 w-full object-cover" />
        ) : (
          header &&
          header !== "text" && (
            <div className="grid h-28 place-items-center bg-violet-100 text-sm text-violet-900">
              <span className="inline-flex items-center gap-2">
                {header === "video" ? <Play className="size-4" /> : <FileText className="size-4" />}
                {header === "video" ? t("video") : header === "document" ? t("file") : t("photo")}
              </span>
            </div>
          )
        )}
        <div className="space-y-1 px-3 py-2 text-[15px] leading-snug">
          {header === "text" && template.header_content && (
            <p className="font-semibold">{rich(template.header_content, template.sample_values?.header ?? [])}</p>
          )}
          <p className="break-words whitespace-pre-wrap">
            {template.body_text ? (
              rich(template.body_text, examples)
            ) : (
              <span className="text-[#5e6a71]">{t("empty")}</span>
            )}
          </p>
          {template.footer_text && <p className="text-[13px] text-[#5e6a71]">{template.footer_text}</p>}
        </div>
        {buttons.map((button, i) => {
          const Icon = ICONS[button.type];
          return (
            <p
              key={i}
              className="flex items-center justify-center gap-1.5 border-t border-[#e8eaec] px-3 py-2.5 text-sm font-medium text-[#006d9c]"
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{button.text || t("button")}</span>
            </p>
          );
        })}
      </div>
    </div>
  );
}
