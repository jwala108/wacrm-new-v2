import type { MessageTemplate } from '@/types';
import { extractTemplateVariables } from './template-validators';

/** What a blank of a template stands for. Stored per key in message_templates.blanks. */
export const TEMPLATE_BLANKS = ['name', 'date', 'other'] as const;
export type TemplateBlank = (typeof TEMPLATE_BLANKS)[number];
export type TemplateBlanks = Record<string, TemplateBlank>;

/** Meta's own editor names its blanks: {{customer_name}}. Not {{company_name}}. */
const NAME_KEY = /^((customer|first|full|contact|lead)_)?name$/i;

/** What this blank is, or undefined for a template that never said. */
export function blankKind(
  template: Pick<MessageTemplate, 'blanks'>,
  key: string,
): TemplateBlank | undefined {
  return template.blanks?.[key] ?? (NAME_KEY.test(key) ? 'name' : undefined);
}

/** The blanks that fill themselves. The rest a person still has to choose. */
export function knownVariables(
  template: Pick<MessageTemplate, 'blanks' | 'body_text'>,
): Record<string, { type: 'field'; value: string }> {
  return Object.fromEntries(
    extractTemplateVariables(template.body_text)
      .filter((key) => blankKind(template, key) === 'name')
      .map((key) => [key, { type: 'field', value: 'name' }]),
  );
}

/** Keeps only what the column may hold. */
export function cleanBlanks(value: unknown): TemplateBlanks | null {
  if (!value || typeof value !== 'object') return null;
  const entries = Object.entries(value).filter(
    ([key, kind]) => /^\d{1,3}$/.test(key) && (TEMPLATE_BLANKS as readonly unknown[]).includes(kind),
  );
  return entries.length > 0 ? (Object.fromEntries(entries) as TemplateBlanks) : null;
}

export type BlankLabels = Record<TemplateBlank, string>;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Hi [Name]" as Meta wants it: "Hi {{1}}", and what {{1}} is. */
export function toMetaBody(
  text: string,
  labels: BlankLabels,
): { body_text: string; blanks: TemplateBlanks } {
  const blanks: TemplateBlanks = {};
  const kindOf = new Map(TEMPLATE_BLANKS.map((kind) => [labels[kind].toLowerCase(), kind]));
  const token = new RegExp(`\\[(${TEMPLATE_BLANKS.map((k) => escapeRegExp(labels[k])).join('|')})\\]`, 'gi');
  let n = 0;
  const body_text = text.replace(token, (_, label: string) => {
    n += 1;
    blanks[n] = kindOf.get(label.toLowerCase())!;
    return `{{${n}}}`;
  });
  return { body_text, blanks };
}

/** The other way round, for the editor and the list. */
export function toEditorText(
  template: Pick<MessageTemplate, 'body_text' | 'blanks'>,
  labels: BlankLabels,
): string {
  return template.body_text.replace(
    /\{\{([A-Za-z0-9_]+)\}\}/g,
    (_, key: string) => `[${labels[blankKind(template, key) ?? 'other']}]`,
  );
}
