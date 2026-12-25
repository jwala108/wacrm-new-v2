import { googleClick } from '@/lib/landing/lead'
import { callingCodeOf, readLead } from '@/lib/meta-pages/lead'
import { phoneVariants } from '@/lib/whatsapp/phone-utils'

const id = (value: unknown) => (/^\d{1,25}$/.test(String(value ?? '')) ? String(value) : null)

/** What Google sends for a filled-in form, as add_form_lead() takes it. Null when it is no lead. */
export function googleLead(body: Record<string, unknown>, ownPhone: string | null, now = new Date()) {
  const leadId = typeof body.lead_id === 'string' ? body.lead_id.slice(0, 200) : ''
  if (!leadId || !Array.isArray(body.user_column_data)) return null
  const fields = (body.user_column_data as Record<string, unknown>[]).slice(0, 50).flatMap((column) => {
    const value = column?.string_value
    // Google's own columns are PHONE_NUMBER and so on; a question of one's own has its text in the name.
    const name = String(column?.column_id ?? column?.column_name ?? '')
    if (typeof value !== 'string' || !name) return []
    const own = /^[A-Z_]+$/.test(name) ? name.toLowerCase() : String(column.column_name || name)
    return [{ name: own.slice(0, 200), values: [value.slice(0, 1000)] }]
  })
  const who = readLead({ id: leadId, created_time: '', field_data: fields }, callingCodeOf(ownPhone && `+${ownPhone}`))
  const at = new Date(typeof body.lead_submit_time === 'string' ? body.lead_submit_time : now)
  return {
    ...who,
    id: leadId,
    at: (Number.isNaN(at.getTime()) || at > now ? now : at).toISOString(),
    page_id: 'google',
    form_id: id(body.form_id) ?? 'google',
    form_name: 'Google lead form',
    ad_id: id(body.creative_id),
    source: 'google' as const,
    phones: who.phone ? phoneVariants(who.phone) : [],
    web: { google: googleClick(new URLSearchParams({ gclid: String(body.gcl_id ?? '') })) },
  }
}
