import { PHONE_COUNTRIES } from '@/lib/contacts/phone-country'
import { isValidE164, parseInternationalPhone } from '@/lib/whatsapp/phone-utils'

/** A filled-in form, as Meta gives it. */
export interface MetaLead {
  id: string
  created_time: string
  ad_id?: string
  form_id?: string
  field_data?: { name: string; values?: string[] }[]
  /** Only when the token may read ads. */
  ad_name?: string
  adset_id?: string
  adset_name?: string
  campaign_id?: string
  campaign_name?: string
  /** fb or ig. */
  platform?: string
  /** The permission boxes of the form. */
  custom_disclaimer_responses?: { checkbox_key?: string; is_checked?: string | boolean }[]
}

export interface Answer {
  name: string
  value: string
}

/** The country code a number starts with: "91" for the business's own number. */
export function callingCodeOf(phone: string | null | undefined): string | null {
  const digits = parseInternationalPhone(phone)
  return PHONE_COUNTRIES.map((c) => c.callingCode)
    .filter((code) => digits?.startsWith(code))
    .sort((a, b) => b.length - a.length)[0] ?? null
}

/** Countries where every number is equally long: one digit less is a typing mistake. */
const DIGITS: Record<string, number> = { '91': 10, '1': 10 }
const isWhole = (phone: string) =>
  Object.entries(DIGITS).every(([code, digits]) => !phone.startsWith(code) || phone.length === code.length + digits)

/** Meta fills in "+91…" itself, but people may type their number without it. */
export function leadPhone(raw: string, callingCode: string | null): string | null {
  const phone = readPhone(raw, callingCode)
  return phone && isWhole(phone) ? phone : null
}

function readPhone(raw: string, callingCode: string | null): string | null {
  const international = parseInternationalPhone(raw)
  if (international || raw.trim().startsWith('+')) return international
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length < 8 || !callingCode) return null
  const full = digits.startsWith(callingCode) && digits.length > 10 ? digits : callingCode + digits
  return isValidE164(full) ? full : null
}

/** "what_is_your_budget?" is how Meta names a question. */
export function questionText(name: string): string {
  const words = name.replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const answerFor = (answers: Answer[], name: string) => answers.find((a) => a.name === name)?.value

/** Meta fills its own test leads with "<test lead: dummy data for full_name>". */
export const isTestLead = (answers: Answer[]) => answers.some((a) => a.value.startsWith('<test lead:'))

/** Ticked a permission box. Null when the form has none. */
export function consentOf(lead: MetaLead): boolean | null {
  const boxes = lead.custom_disclaimer_responses
  // Meta sends "1", a true, or nothing for a box left empty.
  return boxes?.length ? boxes.some((b) => b.is_checked === true || b.is_checked === '1' || b.is_checked === 'true') : null
}

/**
 * Who filled it in, out of the answers. Own questions can have any name;
 * `fields` says where an answer goes when somebody chose it in the settings.
 */
export function readLead(lead: Pick<MetaLead, 'field_data'>, callingCode: string | null, fields: Record<string, string> = {}) {
  const answers: Answer[] = (lead.field_data ?? [])
    .map(({ name, values }) => ({ name, value: (values ?? []).join(', ').trim() }))
    .filter((a) => a.value)
  const chosen = (to: string) => answers.find((a) => fields[a.name] === to)?.value
  // An answer sent somewhere else no longer fills this by its name.
  const answer = (name: string) => (fields[name] ? undefined : answerFor(answers, name))
  const phone = chosen('phone') ??
    ['phone_number', 'whatsapp_number', 'work_phone_number'].map(answer).find(Boolean) ??
    answers.find((a) => !fields[a.name] && /phone|mobile|whats ?app/i.test(a.name) && leadPhone(a.value, callingCode))?.value
  return {
    phone: phone ? leadPhone(phone, callingCode) : null,
    typed_phone: phone ?? null,
    name: chosen('name') ?? answer('full_name') ?? ([answer('first_name'), answer('last_name')].filter(Boolean).join(' ') || null),
    email: chosen('email') ?? answer('email') ?? answer('work_email') ?? null,
    company: chosen('company') ?? answer('company_name') ?? null,
    answers,
  }
}
