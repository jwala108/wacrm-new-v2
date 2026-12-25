import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { dispatchFirstStage } from '@/lib/capi/dispatch'
import { sendDripMessage } from '@/lib/drip/runner'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { phoneVariants } from '@/lib/whatsapp/phone-utils'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { callingCodeOf, readLead, type MetaLead } from './lead'
import { all, pageToken, type MetaPage } from './pages'

const DAY = 86_400_000
/** Meta keeps leads for 90 days. */
export const KEPT_DAYS = 90

/** The country of the business, for numbers typed without one. */
async function ownCallingCode(db: SupabaseClient, accountId: string, token: string): Promise<string | null> {
  const { data } = await db.from('whatsapp_config').select('phone_number_id').eq('account_id', accountId).single()
  const number = await metaCall(token, `${data?.phone_number_id}?fields=display_phone_number`).catch(() => null)
  return callingCodeOf(number?.display_phone_number as string | undefined)
}

export async function firstMessage(db: SupabaseClient, page: Pick<MetaPage, 'account_id' | 'first_message'>, contactId: string, userId: string) {
  if (!page.first_message) return
  const conversation = await findOrCreateConversationRow(db, page.account_id, contactId, userId)
  const sent = await sendDripMessage(db, {
    account_id: page.account_id, contact_id: contactId, conversation_id: conversation.id,
    user_id: userId, message: page.first_message,
  })
  if (sent.outcome !== 'sent') console.error('[form-leads] first message:', sent.outcome, sent.error)
}

/** Brings the leads of one Page into Contacts. Safe to run twice. Returns how many were new. */
export async function syncLeads(db: SupabaseClient, page: MetaPage, days?: number): Promise<number> {
  const startedAt = new Date()
  let added = 0
  let problem: string | null = null
  try {
    const own = await metaToken(db, page.account_id)
    if (!own) throw new Error('WhatsApp is not connected')
    const [token, callingCode, userId] = await Promise.all([
      pageToken(own, page.page_id),
      ownCallingCode(db, page.account_id, own),
      resolveAuditUserId(db, page.account_id),
    ])
    // A day of overlap: Meta sometimes shows a lead late.
    const since = days
      ? startedAt.getTime() - days * DAY
      : Math.max(Date.parse(page.leads_read_at ?? startedAt.toISOString()) - DAY, startedAt.getTime() - KEPT_DAYS * DAY)
    const only = encodeURIComponent(JSON.stringify([
      { field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(since / 1000) },
    ]))
    const forms = await all<{ id: string; name?: string }>(token, `${page.page_id}/leadgen_forms?fields=id,name&limit=100`)
    for (const form of forms) {
      const leads = await all<MetaLead>(token, `${form.id}/leads?fields=id,created_time,ad_id,field_data&filtering=${only}&limit=100`)
      for (const lead of leads.reverse()) {
        const who = readLead(lead, callingCode)
        const quiet = !page.leads_since || Date.parse(lead.created_time) < Date.parse(page.leads_since)
        const { data, error } = await db.rpc('add_form_lead', {
          p_account_id: page.account_id,
          p_user_id: userId,
          p_lead: {
            ...who, id: lead.id, page_id: page.page_id, form_id: form.id, form_name: form.name, ad_id: lead.ad_id,
            at: lead.created_time, phones: who.phone ? phoneVariants(who.phone) : [],
          },
          p_quiet: quiet,
        })
        if (error) throw new Error(error.message)
        if (!data) continue
        added++
        if (!quiet) {
          await dispatchFirstStage(db, page.account_id, data.contact_id)
            .catch((err) => console.error('[form-leads] event:', err instanceof Error ? err.message : err))
        }
        // The lead is in; a message that fails must not stop the others.
        if (data.may_write) {
          await firstMessage(db, page, data.contact_id, userId)
            .catch((err) => console.error('[form-leads] first message:', err instanceof Error ? err.message : err))
        }
      }
    }
  } catch (err) {
    problem = err instanceof MetaApiError ? (err.details ?? err.message) : err instanceof Error ? err.message : String(err)
    console.error(`[form-leads] page ${page.page_id}:`, problem)
  }
  const { error } = await db.from('meta_pages')
    .update({ leads_problem: problem, ...(problem ? {} : { leads_read_at: startedAt.toISOString() }) })
    .eq('id', page.id)
  if (error) console.error('[form-leads] saving the state failed:', error.message)
  return added
}
