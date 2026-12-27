import { useTranslations } from "next-intl";

import { blankKind } from "@/lib/whatsapp/template-blanks";
import type { MessageTemplate } from "@/types";

/**
 * Meta's price per delivered message to an Indian number since 1 October
 * 2026, rounded. shortcut: written here by hand, replace when Meta changes
 * its price list or when the CRM counts costs itself.
 */
export const PRICE: Record<string, string> = { Marketing: "₹0.86", Utility: "₹0.12", Authentication: "₹0.12" };

const REASONS = ["ABUSIVE_CONTENT", "INVALID_FORMAT", "PROMOTIONAL", "TAG_CONTENT_MISMATCH", "SCAM", "INCORRECT_CATEGORY"] as const;

/** Meta sends a code, or a sentence of its own. */
export function rejectionReason(reason: string | null | undefined, t: ReturnType<typeof useTranslations<"Settings.templates">>): string {
  const code = REASONS.find((r) => r === reason);
  if (code) return t(`reason.${code}`);
  return !reason || /^[A-Z_]+$/.test(reason) || reason === "Rejected by Meta" ? t("reason.unknown") : reason;
}

/** What to call a blank where a template is used: "Name", or {{2}} when it never said. */
export function useBlankLabel(): (template: Pick<MessageTemplate, "blanks">, key: string) => string {
  const t = useTranslations("Settings.templates.blank");
  return (template, key) => {
    const kind = blankKind(template, key);
    return kind ? t(kind) : `{{${key}}}`;
  };
}
