import type { MessageTemplate, TemplateButton } from '@/types';
import { optOutIntent } from '@/lib/contacts/opt-out';
import { bodyProblem, extractVariableIndices, type BodyProblem } from './template-validators';

/**
 * What a person should look at before a template goes to Meta. `stop`: Meta
 * is sure to refuse it. `warn`: it may cost more, or hurt the number.
 * The wording and the buttons that fix it live in the editor.
 */
export type TemplateCheckId =
  | BodyProblem
  | 'empty'
  | 'exampleMissing'
  | 'strayBrace'
  | 'tooManyBlanks'
  | 'personName'
  | 'offerAsUpdate'
  | 'noStop'
  | 'shortLink';

export interface TemplateCheck {
  id: TemplateCheckId;
  level: 'stop' | 'warn';
  /** The word it is about. */
  value?: string;
}

const OFFER =
  /\b(offers?|discounts?|sale|cashback|bonus|coupons?|promo|deals?|buy now|shop now|limited time|kharid\w*|chh?oot|muft)\b|(?<!feel )\bfree\b|\d+\s*% ?off|ऑफर|ऑफ़र|छूट|डिस्काउंट|मुफ्त|मुफ़्त|सेल/iu;

const SHORT_LINK = /\b(bit\.ly|tinyurl\.com|goo\.gl|t\.co|cutt\.ly|rb\.gy|is\.gd|wa\.me|api\.whatsapp\.com)\b/i;

const GREETED = /^\s*(?:hi+|hello|hey|dear|namaste|namaskar|नमस्ते|नमस्कार)[\s,]+([\p{L}\p{M}]{3,})(\s+ji\b|\s*[,!\n]|)/iu;

const NOT_A_NAME = new Set(
  'there all everyone everybody team sir madam maam mam friend friends customer customers member members user users dear guys folks sab sabhi aap aapko dost dosto doston bhai thanks thank again आप सभी सब दोस्तों'.split(' '),
);

/** Written in small letters with no comma, only a well-known name gives it away. */
const COMMON_NAMES = new Set(
  'aarav aditi aditya ajay akash amit anil anita anjali ankit ankita arjun arun ashish deepak divya gaurav karan kavita kiran manish manoj mohit mukesh neha nikhil nisha pankaj pooja prakash priya rahul raj rajesh rakesh ravi ritu rohit sachin sandeep sanjay sanjeev shweta sneha sonia sunil sunita suresh swati varun vijay vikas vikram vinod vishal vivek'.split(' '),
);

/** "Hello Sachin": a name typed where the blank should be. */
export function typedName(body: string): string | null {
  const [, word, after] = GREETED.exec(body) ?? [];
  if (!word) return null;
  const plain = word.toLowerCase();
  if (NOT_A_NAME.has(plain)) return null;
  return after || COMMON_NAMES.has(plain) ? word : null;
}

export const isStopButton = (button: TemplateButton) =>
  button.type === 'QUICK_REPLY' && optOutIntent(button.text) === 'stop';

export function templateChecks(template: {
  category: MessageTemplate['category'];
  body_text: string;
  buttons?: TemplateButton[];
  /** One example per blank. */
  examples: string[];
}): TemplateCheck[] {
  const { body_text: body, category, buttons = [], examples } = template;
  if (!body.trim()) return [{ id: 'empty', level: 'stop' }];

  const out: TemplateCheck[] = [];
  const problem = bodyProblem(body);
  if (problem) out.push({ id: problem, level: 'stop' });
  else if (/(^|[^{])\{\s*\w+\s*\}(?!\})/.test(body)) out.push({ id: 'strayBrace', level: 'warn' });

  const blanks = extractVariableIndices(body).length;
  if (examples.length < blanks || examples.some((e) => !e.trim())) {
    out.push({ id: 'exampleMissing', level: 'stop' });
  }
  const words = body.replace(/\{\{\w+\}\}/g, ' ').match(/[\p{L}\p{M}\p{N}]+/gu)?.length ?? 0;
  if (blanks > 0 && words < blanks * 3) out.push({ id: 'tooManyBlanks', level: 'warn' });

  const name = typedName(body);
  if (name) out.push({ id: 'personName', level: 'warn', value: name });

  const links = [body, ...buttons.map((b) => (b.type === 'URL' ? b.url : ''))].join(' ');
  const short = SHORT_LINK.exec(links);
  if (short) out.push({ id: 'shortLink', level: 'warn', value: short[0] });

  if (category === 'Utility') {
    const offer = OFFER.exec(body);
    if (offer) out.push({ id: 'offerAsUpdate', level: 'warn', value: offer[0] });
  } else if (category === 'Marketing' && !buttons.some(isStopButton)) {
    out.push({ id: 'noStop', level: 'warn' });
  }
  return out;
}

/** The name, or the name with a number when it is taken. */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

/** A name Meta takes ("followup_after_enquiry"), made from the message itself. */
export function templateNameFrom(text: string, taken: ReadonlySet<string>): string {
  const words = text
    .replace(/\[[^\]]*\]|\{\{\w+\}\}/g, ' ')
    .toLowerCase()
    .replace(/^[^a-z0-9]*(hi+|hello|hey|dear|namaste)\b/, '')
    .match(/[a-z0-9]+/g);
  return freeName((words ?? []).slice(0, 4).join('_').slice(0, 60) || 'message', taken);
}
