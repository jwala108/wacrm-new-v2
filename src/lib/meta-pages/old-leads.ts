import { phoneVariants } from '@/lib/whatsapp/phone-utils'
import { isTestLead, readLead, type MetaLead } from './lead'
import type { MetaForm } from './pages'
import { eachForm, leadsOf, type Desk } from './sync-leads'

/** So many ids in one request, or its address gets too long. */
const parts = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

export interface OldLeads {
  form_id: string
  /** In Meta for these days. */
  found: number
  /** The person is in Contacts already. */
  known: number
  /** No phone number that works, and no email. */
  bad: number
}

/** The leads Meta still has for these days, without the test leads. */
export async function readOldLeads(desk: Desk, forms: MetaForm[], since: number, until: number) {
  return eachForm(forms, async (form) => ({
    form,
    leads: (await leadsOf(desk, form.form_id, since, until))
      .filter((lead) => !isTestLead(readLead(lead, null).answers)),
  }))
}

/** What an import would do, before it does anything. */
export async function countOldLeads(desk: Desk, read: { form: MetaForm; leads: MetaLead[] }[]): Promise<OldLeads[]> {
  const { db, page, callingCode } = desk
  const all = read.flatMap(({ form, leads }) => leads.map((lead) => ({ form, lead, who: readLead(lead, callingCode, form.rules.fields) })))
  const here = new Set<string>()
  for (const part of parts(all.map(({ lead }) => lead.id), 200)) {
    const { data, error } = await db.from('form_leads').select('leadgen_id').eq('account_id', page.account_id).not('contact_id', 'is', null).in('leadgen_id', part)
    if (error) throw new Error(error.message)
    data.forEach((lead) => here.add(lead.leadgen_id))
  }
  const phones = new Set<string>()
  for (const part of parts([...new Set(all.flatMap(({ who }) => (who.phone ? phoneVariants(who.phone) : [])))], 200)) {
    const { data, error } = await db.from('contacts').select('phone_normalized').eq('account_id', page.account_id).in('phone_normalized', part)
    if (error) throw new Error(error.message)
    data.forEach((contact) => phones.add(contact.phone_normalized))
    const extra = await db.from('contact_phones').select('phone_normalized').eq('account_id', page.account_id).in('phone_normalized', part)
    if (extra.error) throw new Error(extra.error.message)
    extra.data.forEach((row) => phones.add(row.phone_normalized))
  }
  const emails = new Set<string>()
  for (const part of parts([...new Set(all.flatMap(({ who }) => (!who.phone && who.email ? [who.email] : [])))], 100)) {
    const { data, error } = await db.from('contacts').select('email').eq('account_id', page.account_id).in('email', part)
    if (error) throw new Error(error.message)
    data.forEach((contact) => emails.add(contact.email))
  }
  return read.map(({ form, leads }) => {
    const mine = all.filter((x) => x.form === form)
    const known = mine.filter(({ lead, who }) =>
      here.has(lead.id) || (who.phone ? phoneVariants(who.phone).some((p) => phones.has(p)) : who.email ? emails.has(who.email) : false))
    return { form_id: form.form_id, found: leads.length, known: known.length, bad: mine.filter(({ who }) => !who.phone && !who.email).length }
  })
}
