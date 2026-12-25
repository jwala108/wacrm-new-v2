import { PHONE_COUNTRIES } from '@/lib/contacts/phone-country'
import { isValidE164, parseInternationalPhone } from '@/lib/whatsapp/phone-utils'

/** A filled-in form, as Meta gives it. */
export interface MetaLead {
  id: string
  created_time: string
  ad_id?: string
  form_id?: string
  field_data?: { name: string; values?: string[] }[]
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

/** Meta fills in "+91…" itself, but people may type their number without it. */
export function leadPhone(raw: string, callingCode: string | null): string | null {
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

/** Who filled it in, out of the answers. Own questions can have any name. */
export function readLead(lead: MetaLead, callingCode: string | null) {
  const answers: Answer[] = (lead.field_data ?? [])
    .map(({ name, values }) => ({ name, value: (values ?? []).join(', ').trim() }))
    .filter((a) => a.value)
  const answer = (name: string) => answers.find((a) => a.name === name)?.value
  const phone =
    ['phone_number', 'whatsapp_number', 'work_phone_number'].map(answer).find(Boolean) ??
    answers.find((a) => /phone|mobile|whats ?app/i.test(a.name) && leadPhone(a.value, callingCode))?.value
  return {
    phone: phone ? leadPhone(phone, callingCode) : null,
    name: answer('full_name') ?? ([answer('first_name'), answer('last_name')].filter(Boolean).join(' ') || null),
    email: answer('email') ?? answer('work_email') ?? null,
    company: answer('company_name') ?? null,
    answers,
  }
}
