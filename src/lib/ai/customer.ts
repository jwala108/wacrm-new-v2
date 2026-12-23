import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContactReferralSource } from '@/lib/contacts/referral-source'

const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/**
 * What the CRM knows about the customer, as short prompt lines: name,
 * current lead stage and the ad they came from. Best-effort: returns ''
 * when nothing is known or the lookup fails.
 */
export async function loadCustomerContext(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<string> {
  try {
    const { data, error } = await db
      .from('contacts')
      .select('name, referral_source, lead_stage:lead_stages!lead_stage_id(name)')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()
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
    return lines.join('\n')
  } catch (err) {
    console.error('[ai] could not load the customer details:', err)
    return ''
  }
}
