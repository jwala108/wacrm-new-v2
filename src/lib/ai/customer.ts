import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContactReferralSource } from '@/lib/contacts/referral-source'
import { questionText, type Answer } from '@/lib/meta-pages/lead'
import { ordersText } from '@/lib/store/ai'
import { readRules } from '@/lib/meta-pages/rules'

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
      db.from('form_leads').select('form_id, form_name, answers, lead_at').eq('contact_id', contactId).eq('account_id', accountId)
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
    const filled = (forms ?? []) as { form_id: string; form_name: string | null; answers: Answer[]; lead_at: string }[]
    // Each Meta form can keep its answers from the AI agent; its settings know the questions as people saw them.
    const { data: settings } = filled.length
      ? await db.from('meta_forms').select('form_id, rules, questions').eq('account_id', accountId).in('form_id', filled.map((f) => f.form_id))
      : { data: [] }
    for (const form of filled) {
      const own = (settings as { form_id: string; rules: unknown; questions: { key: string; label: string }[] }[] | null)?.find((s) => s.form_id === form.form_id)
      if (own && !readRules(own.rules).ai_reads) continue
      const answers = form.answers.slice(0, 30).map((a) => `${clean(own?.questions.find((q) => q.key === a.name)?.label ?? questionText(a.name), 200)}: ${clean(a.value, 500)}`)
      lines.push(
        [`Filled in the form "${clean(form.form_name, 100) || 'no name'}" on ${form.lead_at.slice(0, 10)}`, ...answers].join('\n- ')
      )
    }
    const orders = await ordersText(db, accountId, contactId)
    if (orders) lines.push(orders)
    return lines.join('\n')
  } catch (err) {
    console.error('[ai] could not load the customer details:', err)
    return ''
  }
}
