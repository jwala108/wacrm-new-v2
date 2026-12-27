/**
 * What a flow decides, without touching the database or WhatsApp. The
 * engine and the test chat in the editor share it, so a test shows what
 * a customer will really get.
 */

import { getT } from "@/lib/i18n/translate";
import { matchesWholeWord } from "@/lib/whole-word";
import type {
  CollectInputNodeConfig,
  ConditionNodeConfig,
  KeywordTriggerConfig,
  SendButtonsNodeConfig,
  SendListNodeConfig,
} from "./types";

/**
 * Given a node + the customer's reply_id, return the next_node_key
 * to advance to, or `null` if no option matches.
 */
export function matchReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  reply_id: string,
): string | null {
  if (node.node_type === "send_buttons") {
    const cfg = node.config as unknown as SendButtonsNodeConfig;
    const hit = cfg.buttons?.find((b) => b.reply_id === reply_id);
    return hit?.next_node_key ?? null;
  }
  if (node.node_type === "send_list") {
    const cfg = node.config as unknown as SendListNodeConfig;
    for (const section of cfg.sections ?? []) {
      const hit = section.rows?.find((r) => r.reply_id === reply_id);
      if (hit) return hit.next_node_key;
    }
    return null;
  }
  return null;
}

/** A customer may type the option instead of tapping it. */
export function matchTypedOption(
  node: { node_type: string; config: Record<string, unknown> },
  text: string,
): string | null {
  const typed = text.trim().toLowerCase();
  const options =
    node.node_type === "send_buttons"
      ? (node.config as unknown as SendButtonsNodeConfig).buttons
      : node.node_type === "send_list"
        ? (node.config as unknown as SendListNodeConfig).sections?.flatMap((s) => s.rows)
        : undefined;
  if (!typed) return null;
  return options?.find((o) => o.title?.trim().toLowerCase() === typed)?.next_node_key ?? null;
}

/**
 * Does this message start the flow? Whole words unless the flow says
 * otherwise, so "hi" does not fire on "nahi" or "Delhi".
 */
export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig,
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const haystack = cfg.case_sensitive ? text : text.toLowerCase();
  return cfg.keywords.some((raw) => {
    if (!raw) return false;
    const needle = cfg.case_sensitive ? raw : raw.toLowerCase();
    if (cfg.match_type === "exact") return haystack.trim() === needle;
    if (cfg.match_type === "contains") return haystack.includes(needle);
    return matchesWholeWord(text, raw, cfg.case_sensitive);
  });
}

/** Is this an answer the question accepts? */
export function isValidAnswer(
  check: CollectInputNodeConfig["validation"],
  answer: string,
): boolean {
  if (check === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer);
  if (check === "phone") {
    const digits = answer.replace(/\D/g, "").length;
    return /^\+?[\d\s().-]+$/.test(answer) && digits >= 7 && digits <= 15;
  }
  if (check === "number") return /^[+-]?\d[\d,]*(\.\d+)?$/.test(answer);
  return answer !== "";
}

/** What to say when the answer is not accepted. */
export function retryText(cfg: CollectInputNodeConfig): string {
  if (cfg.retry_text?.trim()) return cfg.retry_text;
  const t = getT("Flows.runtime");
  if (cfg.validation === "email") return t("retryEmail");
  if (cfg.validation === "phone") return t("retryPhone");
  if (cfg.validation === "number") return t("retryNumber");
  return cfg.prompt_text;
}

/** Customers type "yes", "Yes" and "YES " for the same thing. */
const norm = (v: string | undefined) => (v ?? "").trim().toLowerCase();

/**
 * Evaluate a `condition` node's predicate against the current run
 * state. Exported pure for unit testing — the engine wraps it with a
 * DB lookup for `tag` / `contact_field` subjects.
 */
export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig["operator"];
  /**
   * Resolved value of the subject. `undefined` means the subject is
   * absent (no var with that key / no such tag / contact field is
   * null). Pure function: caller does the DB lookup.
   */
  subjectValue: string | undefined;
  /** The configured comparison value, when applicable. */
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case "present":
      return args.subjectValue !== undefined && args.subjectValue !== "";
    case "absent":
      return args.subjectValue === undefined || args.subjectValue === "";
    case "equals":
      if (args.subjectValue === undefined) return false;
      return norm(args.subjectValue) === norm(args.configValue);
    case "contains":
      if (args.subjectValue === undefined) return false;
      return norm(args.subjectValue).includes(norm(args.configValue));
  }
}

/**
 * Tiny `{{vars.foo}}` interpolation. Used by send_message + collect_input
 * prompt text so a captured `name` can show up in the next prompt
 * ("Thanks {{vars.name}}, what's your email?"). Missing vars render as
 * empty string — the same behavior as the automations engine.
 */
export function interpolateVars(template: string, vars: Record<string, unknown>): string {
  if (!template) return "";
  return template.replace(/\{\{vars\.([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

/**
 * `interpolateVars` for optional config fields (header_text, footer_text,
 * list section titles, row descriptions). An absent field stays absent
 * — `interpolateVars(undefined)` would return "" and meta-api treats
 * header/footer/description by truthiness, so "" is harmless there, but
 * keeping `undefined` means the payload we log and send matches what
 * the author configured rather than sprouting empty strings.
 */
export function interpolateOptionalVars(
  template: string | undefined,
  vars: Record<string, unknown>,
): string | undefined {
  return template === undefined || template === null
    ? undefined
    : interpolateVars(template, vars);
}
