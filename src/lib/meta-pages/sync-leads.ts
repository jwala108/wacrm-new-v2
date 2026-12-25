import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { dispatchFirstStage, dispatchLeadStageEvent } from '@/lib/capi/dispatch'
import type { DripMessage } from '@/lib/drip/message'
import { sendDripMessage } from '@/lib/drip/runner'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { phoneVariants } from '@/lib/whatsapp/phone-utils'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { refreshForms } from './forms'
import { callingCodeOf, consentOf, isTestLead, leadPhone, readLead, type Answer, type MetaLead } from './lead'
import { all, pageToken, reasonOf, savedForms, type MetaForm, type MetaPage } from './pages'
import { rulesFor } from './rules'

const DAY = 86_400_000
/** Meta keeps leads for 90 days. */
export const KEPT_DAYS = 90
const AT_ONCE = 5

const ALWAYS = 'id,created_time,ad_id,form_id,field_data,custom_disclaimer_responses'
/** Meta gives these only to a token that may read the ads. */
const FROM_ADS = 'ad_name,adset_id,adset_name,campaign_id,campaign_name,platform'

/** The country of the business, for numbers typed without one. */
export async function ownCallingCode(db: SupabaseClient, accountId: string): Promise<string | null> {
  const token = await metaToken(db, accountId)
  if (!token) return null
  const { data } = await db.from('whatsapp_config').select('phone_number_id').eq('account_id', accountId).single()
  const number = await metaCall(token, `${data?.phone_number_id}?fields=display_phone_number`).catch(() => null)
  return callingCodeOf(number?.display_phone_number as string | undefined)
}

export async function firstMessage(
  db: SupabaseClient, page: Pick<MetaPage, 'account_id' | 'first_message'>, contactId: string, userId: string, answers?: Answer[],
) {
  if (!page.first_message) return
  const conversation = await findOrCreateConversationRow(db, page.account_id, contactId, userId)
  const sent = await sendDripMessage(db, {
    account_id: page.account_id, contact_id: contactId, conversation_id: conversation.id,
    user_id: userId, message: page.first_message, answers,
  })
  if (sent.outcome !== 'sent') console.error('[form-leads] first message:', sent.outcome, sent.error)
  return sent
}

/** Sends the first messages whose time has come, or the one of a lead that just came in. */
export async function sendFormMessages(db: SupabaseClient, id?: string): Promise<void> {
  const { data, error } = await db.rpc('take_form_messages', { p_id: id ?? null })
  if (error) return console.error('[form-leads] taking messages failed:', error.message)
  for (const due of data as { id: string; account_id: string; contact_id: string; message: DripMessage; answers: Answer[] }[]) {
    let problem: string | null = null
    let wamid: string | null = null
    let code: number | null = null
    try {
      const sent = await firstMessage(
        db, { account_id: due.account_id, first_message: due.message }, due.contact_id,
        await resolveAuditUserId(db, due.account_id), due.answers,
      )
      wamid = sent?.wamid ?? null
      if (sent?.outcome !== 'sent') problem = sent?.error ?? 'not sent'
      code = sent?.code ?? null
    } catch (err) {
      problem = reasonOf(err)
    }
    if (wamid) await db.from('messages').update({ auto: 'form' }).eq('message_id', wamid)
    const { error: failed } = await db.rpc('settle_form_message', { p_id: due.id, p_wamid: wamid, p_error: problem, p_code: code })
    if (failed) console.error('[form-leads] settling a message failed:', failed.message)
  }
}

export interface Desk {
  db: SupabaseClient
  page: MetaPage
  token: string
  callingCode: string | null
  userId: string
}

/** What reading leads of a Page needs, asked for once. */
export async function openDesk(db: SupabaseClient, page: MetaPage): Promise<Desk> {
  const own = await metaToken(db, page.account_id)
  if (!own) throw new Error('WhatsApp is not connected')
  const [token, callingCode, userId] = await Promise.all([
    pageToken(own, page.page_id),
    ownCallingCode(db, page.account_id),
    resolveAuditUserId(db, page.account_id),
  ])
  return { db, page, token, callingCode, userId }
}

/** With the names of the ad where Meta allows it, else without. */
async function withAds<T>(read: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await read(`${ALWAYS},${FROM_ADS}`)
  } catch (err) {
    // 190: the token is dead, asking for less does not help.
    if (!(err instanceof MetaApiError) || err.code === 190) throw err
    return read(ALWAYS)
  }
}

export type Kept = 'new' | 'known' | 'failed' | 'test' | null

interface HowItCame {
  via: 'hook' | 'check' | 'import'
  quiet?: boolean
  importId?: string
  share?: boolean
  tagId?: string
  /** Somebody corrected the number of a lead that could not come in. */
  phone?: string
}

/** One lead into Contacts, by the rules of its form. Null when it was here already. */
export async function keepLead(desk: Desk, form: MetaForm, lead: MetaLead, how: HowItCame): Promise<Kept> {
  const { db, page, callingCode, userId } = desk
  const { typed_phone, ...who } = readLead(lead, callingCode, form.rules.fields)
  if (how.phone) who.phone = leadPhone(how.phone, callingCode)
  const at = {
    id: lead.id, page_id: page.page_id, form_id: form.form_id, form_name: form.name, ad_id: lead.ad_id, at: lead.created_time,
    ad_name: lead.ad_name, adset_id: lead.adset_id, adset_name: lead.adset_name, campaign_id: lead.campaign_id, campaign_name: lead.campaign_name,
    platform: lead.platform, consent: consentOf(lead), via: how.via, import_id: how.importId, again: Boolean(how.phone),
  }
  const quiet = how.quiet || !page.leads_since || Date.parse(lead.created_time) < Date.parse(page.leads_since)
    || Boolean(form.on_since && Date.parse(lead.created_time) < Date.parse(form.on_since))
  const test = isTestLead(who.answers)
  // Without a number or an email nobody could ever reach this person.
  if (test || (!who.phone && !who.email)) {
    const { data, error } = await db.rpc('keep_form_lead', {
      p_account_id: page.account_id,
      p_lead: { ...at, name: who.name, answers: who.answers, typed_phone },
      p_problem: test ? null : typed_phone ? 'bad_phone' : 'no_contact',
      p_tell: !quiet,
    })
    if (error) throw new Error(error.message)
    return data ? (test ? 'test' : 'failed') : null
  }

  const rules = rulesFor(form.rules, who.answers)
  const { data, error } = await db.rpc('add_form_lead', {
    p_account_id: page.account_id,
    p_user_id: userId,
    p_lead: {
      ...who, ...at, phones: who.phone ? phoneVariants(who.phone) : [], share: how.share,
      rules: { ...rules, tag_ids: [...rules.tag_ids, ...(how.tagId ? [how.tagId] : [])] },
    },
    p_quiet: quiet,
  })
  if (error) throw new Error(error.message)
  if (!data) return null
  // The lead is in; an event or a message that fails must not stop the others.
  if (!quiet) {
    // The form can put its leads at another stage than the first; that one counts then.
    const moved = rules.stage_id && (data.new || rules.keep === 'move') ? rules.stage_id : null
    await (moved
      ? dispatchLeadStageEvent({ db, accountId: page.account_id, contactId: data.contact_id, stageId: moved })
      : dispatchFirstStage(db, page.account_id, data.contact_id))
      .catch((err) => console.error('[form-leads] event:', reasonOf(err)))
  }
  if (data.send_now) await sendFormMessages(db, data.id)
  return data.new ? 'new' : 'known'
}

/** The leads of one form in a time, the oldest first. */
export async function leadsOf(desk: Desk, formId: string, since: number, until?: number): Promise<MetaLead[]> {
  const only = encodeURIComponent(JSON.stringify([
    { field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(since / 1000) },
    ...(until ? [{ field: 'time_created', operator: 'LESS_THAN', value: Math.floor(until / 1000) }] : []),
  ]))
  const leads = await withAds((fields) => all<MetaLead>(desk.token, `${formId}/leads?fields=${fields}&filtering=${only}&limit=100`))
  return leads.reverse()
}

export async function eachForm<T>(forms: MetaForm[], work: (form: MetaForm) => Promise<T>): Promise<T[]> {
  const done: T[] = []
  for (let i = 0; i < forms.length; i += AT_ONCE) done.push(...await Promise.all(forms.slice(i, i + AT_ONCE).map(work)))
  return done
}

/** The backup check: brings what Meta did not tell of. Safe to run twice. Returns how many were new. */
export async function syncLeads(db: SupabaseClient, page: MetaPage): Promise<number> {
  const startedAt = new Date()
  let added = 0
  let problem: string | null = null
  try {
    const desk = await openDesk(db, page)
    // A day of overlap: Meta sometimes shows a lead late.
    const since = Math.max(Date.parse(page.leads_read_at ?? startedAt.toISOString()) - DAY, startedAt.getTime() - KEPT_DAYS * DAY)
    const forms = (await refreshForms(db, page, desk.token)).filter((form) => form.is_on && form.status !== 'DRAFT')
    await eachForm(forms, async (form) => {
      const leads = await leadsOf(desk, form.form_id, since)
      if (!leads.length) return
      const { data: here, error } = await db.from('form_leads').select('leadgen_id')
        .eq('account_id', page.account_id).eq('form_id', form.form_id).gte('lead_at', new Date(since - DAY).toISOString()).limit(10_000)
      if (error) throw new Error(error.message)
      const known = new Set(here.map((lead) => lead.leadgen_id))
      for (const lead of leads) if (!known.has(lead.id) && (await keepLead(desk, form, lead, { via: 'check' }))) added++
    })
  } catch (err) {
    problem = reasonOf(err)
    console.error(`[form-leads] page ${page.page_id}:`, problem)
  }
  const now = startedAt.toISOString()
  const { error } = await db.from('meta_pages').update({
    leads_problem: problem,
    leads_tried_at: now,
    ...(problem
      ? { leads_failing_since: page.leads_failing_since ?? now }
      : { leads_read_at: now, leads_failing_since: null, stop_told_at: null }),
  }).eq('id', page.id)
  if (error) console.error('[form-leads] saving the state failed:', error.message)
  return added
}

/** Meta told us of one lead. If anything goes wrong the backup check brings it. */
export async function receiveLead(db: SupabaseClient, page: MetaPage, leadId: string, formId: string | undefined): Promise<void> {
  try {
    const desk = await openDesk(db, page)
    const lead = await withAds((fields) => metaCall(desk.token, `${leadId}?fields=${fields}`)) as unknown as MetaLead
    const wanted = (forms: MetaForm[]) => forms.find((form) => form.form_id === (formId ?? lead.form_id))
    // Made in Meta since the last check.
    const form = wanted(await savedForms(db, page)) ?? wanted(await refreshForms(db, page, desk.token))
    if (form?.is_on) await keepLead(desk, form, lead, { via: 'hook' })
  } catch (err) {
    console.error(`[form-leads] lead ${leadId}:`, reasonOf(err))
  }
}
