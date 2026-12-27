import type { MessageTemplate, TemplateButton } from '@/types';
import { extractVariableIndices, TEMPLATE_LIMITS, validateTemplatePayload, type TemplatePayload } from './template-validators';
import { toEditorText, toMetaBody, type BlankLabels } from './template-blanks';
import { templateNameFrom } from './template-checks';

/** What the person fills in. The rest of a template follows from it. */
export interface TemplateForm {
  category: MessageTemplate['category'];
  /** With [Name] where Meta wants {{1}}. */
  text: string;
  /** Examples for the "other" blanks, in order. Name and date have their own. */
  details: string[];
  header: 'none' | NonNullable<MessageTemplate['header_type']>;
  headerText: string;
  headerSample: string;
  mediaUrl: string;
  footer: string;
  buttons: TemplateButton[];
  /** '': made from the message. */
  name: string;
  /** '': read from the letters. */
  language: string;
}

export const EMPTY_FORM: TemplateForm = {
  category: 'Marketing',
  text: '',
  details: [],
  header: 'none',
  headerText: '',
  headerSample: '',
  mediaUrl: '',
  footer: '',
  buttons: [],
  name: '',
  language: '',
};

export interface FormWords {
  labels: BlankLabels;
  /** Examples Meta's reviewer sees. */
  examples: { name: string; date: string };
  /** For a message not in Devanagari. */
  language: string;
}

export const isHindi = (text: string) => /[\u0900-\u097F]/.test(text);

export function formFrom(template: MessageTemplate, words: FormWords): TemplateForm {
  const text = toEditorText(template, words.labels);
  const { blanks } = toMetaBody(text, words.labels);
  const samples = template.sample_values?.body ?? [];
  return {
    category: template.category,
    text,
    details: Object.entries(blanks).flatMap(([key, kind]) => (kind === 'other' ? [samples[Number(key) - 1] ?? ''] : [])),
    header: template.header_type ?? 'none',
    headerText: template.header_content ?? '',
    headerSample: template.sample_values?.header?.[0] ?? '',
    mediaUrl: template.header_media_url ?? '',
    footer: template.footer_text ?? '',
    buttons: template.buttons ?? [],
    name: template.name,
    language: template.language ?? '',
  };
}

export function payloadFrom(form: TemplateForm, words: FormWords, taken: ReadonlySet<string>): TemplatePayload {
  const { body_text, blanks } = toMetaBody(form.text.trim(), words.labels);
  let other = 0;
  const body = Object.values(blanks).map((kind) =>
    kind === 'other' ? (form.details[other++] ?? '').trim() : words.examples[kind],
  );
  const header =
    form.header === 'text' && extractVariableIndices(form.headerText).length > 0 ? [form.headerSample.trim()] : undefined;
  return {
    name: form.name.trim() || templateNameFrom(form.text, taken),
    category: form.category,
    language: form.language || (isHindi(form.text) ? 'hi' : words.language),
    header_type: form.header === 'none' ? undefined : form.header,
    header_content: form.header === 'text' ? form.headerText.trim() : undefined,
    header_media_url: form.header !== 'none' && form.header !== 'text' ? form.mediaUrl.trim() || undefined : undefined,
    body_text,
    footer_text: form.footer.trim() || undefined,
    buttons: form.buttons.length
      ? form.buttons.map((b) => (b.type === 'PHONE_NUMBER' ? { ...b, phone_number: b.phone_number.replace(/[^\d+]/g, '') } : b))
      : undefined,
    sample_values: body.length || header ? { ...(body.length && { body }), ...(header && { header }) } : undefined,
    blanks,
  };
}

export type FieldProblem = 'title' | 'media' | 'buttonText' | 'link' | 'phone' | 'code';

/** What is still missing in the fields, or Meta's rule in words when it is something else. */
export function fieldProblem(payload: TemplatePayload): FieldProblem | { message: string } | null {
  if (payload.header_type === 'text' && !payload.header_content) return 'title';
  if (payload.header_type && payload.header_type !== 'text' && !payload.header_media_url) return 'media';
  for (const button of payload.buttons ?? []) {
    if (!button.text.trim()) return 'buttonText';
    if (button.type === 'URL' && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(button.url)) return 'link';
    if (button.type === 'PHONE_NUMBER' && !/^\+?\d{8,15}$/.test(button.phone_number)) return 'phone';
    if (button.type === 'COPY_CODE' && !button.example.trim()) return 'code';
  }
  try {
    validateTemplatePayload(payload);
    return null;
  } catch (error) {
    return { message: error instanceof Error ? error.message : String(error) };
  }
}

/** Meta wants the reply buttons side by side, so a new one joins its own kind. */
export function withButton(buttons: TemplateButton[], button: TemplateButton): TemplateButton[] {
  if (buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal) return buttons;
  const isReply = button.type === 'QUICK_REPLY';
  const last = buttons.findLastIndex((b) => (b.type === 'QUICK_REPLY') === isReply);
  return last === -1 ? [...buttons, button] : buttons.toSpliced(last + 1, 0, button);
}
