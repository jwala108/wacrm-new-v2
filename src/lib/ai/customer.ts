import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContactReferralSource } from '@/lib/contacts/referral-source'
import { questionText, type Answer } from '@/lib/meta-pages/lead'

const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/**
 * What the CRM knows about the customer, as short prompt lines: name,
 * current lead stage, the ad they came from and the forms they filled in.
 * Best-effort: returns ''
 * when nothing is known or the lookup fails.
 */
export async function loadCustomerContext(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<string> {
  try {
    const [{ data, error }, { data: forms }] = await Promise.all([db
      .from('contacts')
      .select('name, referral_source, lead_stage:lead_stages!lead_stage_id(name)')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle(),
      db.from('form_leads').select('form_name, answers, lead_at').eq('contact_id', contactId).eq('account_id', accountId)
        .order('lead_at', { ascending: false }).limit(3)])
    if (error || !data) return ''
    const row = data as unknown as {
      name: string | null
      referral_source: ContactReferralSource | null
      lead_stage: { name: string } | null
    }
    const lines: string[] = []
    const name = clean(row.name, 80)
    if (name) lines.push(`WhatsApp name: ${name}`)
    const stage = clean(row.lead_stage?.name, 60)
    if (stage) lines.push(`Lead stage: ${stage}`)
    const headline = clean(row.referral_source?.headline, 200)
    const body = clean(row.referral_source?.body, 500)
    if (headline || body) {
      lines.push(`First came from this ad: ${[headline, body].filter(Boolean).join('. ')}`)
    }
    for (const form of (forms ?? []) as { form_name: string | null; answers: Answer[]; lead_at: string }[]) {
      const answers = form.answers.slice(0, 30).map((a) => `${clean(questionText(a.name), 200)}: ${clean(a.value, 500)}`)
      lines.push(
        [`Filled in the form "${clean(form.form_name, 100) || 'no name'}" on ${form.lead_at.slice(0, 10)}`, ...answers].join('\n- ')
      )
    }
    return lines.join('\n')
  } catch (err) {
    console.error('[ai] could not load the customer details:', err)
    return ''
  }
}
