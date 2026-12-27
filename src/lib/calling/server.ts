// What the calling routes share. The tables have no policies: every route
// checks the person first and then uses the service-role client.

import type { SupabaseClient } from '@supabase/supabase-js'

import { formatKnowledge, loadKnowledgeSections } from '@/lib/ai/sections'
import { zonedDayKey } from '@/lib/ai/usage-days'
import { createPaymentLink } from '@/lib/billing/razorpay'
import { periodDays } from '@/lib/billing/spend'
import { getT } from '@/lib/i18n/translate'
import { decrypt } from '@/lib/whatsapp/encryption'

import { NO_SETTINGS, type CallModel, type CallRow, type CallSettings } from './calls'
import { PROVIDERS, type CallOrder, type CallResult } from './provider'

/** shortcut: the first part of a large knowledge base, search it during the call if clients have more. */
const KNOWLEDGE_CHARS = 12_000

const CALL_COLUMNS = 'id, contact_id, created_at, model_name, status, minutes, charge, summary, interest, interaction_id, transcript, contact:contacts(name)'

/** Never spread a row into an answer: it holds who made the voice. */
export async function listCalls(db: SupabaseClient, accountId: string, contactId?: string): Promise<CallRow[]> {
  let query = db.from('ai_calls').select(CALL_COLUMNS).eq('account_id', accountId)
  if (contactId) query = query.eq('contact_id', contactId)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  return (data as unknown as {
    id: string; contact_id: string | null; created_at: string; model_name: string; status: CallRow['status']; minutes: number; charge: number
    summary: string | null; interest: string | null; interaction_id: string | null; transcript: CallRow['transcript']; contact: { name: string | null } | null
  }[]).map((c) => ({
    id: c.id,
    contactId: c.contact_id,
    lead: c.contact?.name ?? null,
    at: c.created_at,
    model: c.model_name,
    status: c.status,
    minutes: c.minutes,
    charge: c.charge,
    summary: c.summary,
    interest: c.interest,
    recorded: !!c.interaction_id,
    transcript: c.transcript,
  }))
}

export async function loadCalling(db: SupabaseClient, accountId: string): Promise<{ models: CallModel[]; settings: CallSettings; number: string | null; ready: boolean }> {
  const [models, saved, number] = await Promise.all([
    db.rpc('call_models_for', { p_account: accountId }),
    db.from('call_settings').select('model_id, language, business, opening, script, call_from, call_to').eq('account_id', accountId).maybeSingle(),
    db.from('call_numbers').select('phone').eq('account_id', accountId).maybeSingle(),
  ])
  const failed = models.error ?? saved.error ?? number.error
  if (failed) throw failed
  const list = models.data as CallModel[]
  const settings: CallSettings = saved.data
    ? { ...saved.data, call_from: saved.data.call_from.slice(0, 5), call_to: saved.data.call_to.slice(0, 5) } as CallSettings
    : NO_SETTINGS
  const phone = (number.data?.phone as string | undefined) ?? null
  return {
    models: list,
    settings,
    number: phone,
    ready: Boolean(phone && settings.business && settings.script && list.some((m) => m.id === settings.model_id)),
  }
}

export interface Balance { balance: number; held: number }
export async function balancesOf(db: SupabaseClient, accounts: string[], agencies: string[] = []): Promise<Map<string, Balance>> {
  const { data, error } = await db.rpc('call_balances', { p_accounts: accounts, p_agencies: agencies })
  if (error) throw error
  return new Map((data as (Balance & { account_id: string | null; agency_id: string | null })[])
    .map((b) => [(b.account_id ?? b.agency_id)!, { balance: b.balance, held: b.held }]))
}
export const EMPTY: Balance = { balance: 0, held: 0 }

export async function isPlatformAgency(db: SupabaseClient, agencyId: string | null): Promise<boolean> {
  const { data, error } = await db.rpc('is_platform_agency', { p_agency: agencyId })
  if (error) throw error
  return data === true
}

const finish = (db: SupabaseClient, call: string, key: string, result: Partial<CallResult> | { status: 'lost'; failure: string }) =>
  db.rpc('finish_ai_call', { p_call: call, p_key: key, p: result })

/** Call a lead. What stops it comes back as text for the person. */
export async function callLead(
  db: SupabaseClient,
  { accountId, contactId, userId, saidYes, baseUrl }: { accountId: string; contactId: string; userId: string; saidYes: boolean; baseUrl: string },
): Promise<{ callId: string } | { error: string; code: string }> {
  const t = getT('Api.calling')
  const { data, error } = await db.rpc('start_ai_call', { p_account: accountId, p_contact: contactId, p_user: userId, p_said_yes: saidYes })
  if (error) throw error
  if (data.error) {
    return { code: data.error, error: t(data.error, { from: data.from?.slice(0, 5) ?? '', to: data.to?.slice(0, 5) ?? '', need: data.need ?? 0 }) }
  }
  // From here on money is held: whatever happens, the call gets an end.
  const order = data as CallOrder
  let failure: { failure: string; sure: boolean }
  try {
    const knowledge = formatKnowledge(await loadKnowledgeSections(db, accountId)).slice(0, KNOWLEDGE_CHARS)
    const url = `${baseUrl}/api/calling/result?${new URLSearchParams({ call: order.call, key: order.key })}`
    const started = await PROVIDERS[order.provider].start({ ...order, apiKey: decrypt(order.apiKey) }, knowledge, url)
    if ('attempt' in started) {
      const { error: kept } = await db.from('ai_calls').update({ attempt_id: started.attempt }).eq('id', order.call)
      if (kept) console.error('[calling] attempt not saved:', kept.message)
      return { callId: order.call }
    }
    failure = started
  } catch (err) {
    failure = { failure: err instanceof Error ? err.message : 'unknown', sure: true }
  }
  console.error('[calling] not started:', order.call, failure.failure)
  // 'lost' gives the money back but still takes a result, should the phone have rung.
  const { error: ended } = await finish(db, order.call, order.key, { status: failure.sure ? 'failed' : 'lost', failure: failure.failure })
  if (ended) throw ended
  return { code: 'failed', error: t('failed') }
}

/** False: no such call, or not a result. */
export async function saveResult(db: SupabaseClient, call: string, key: string, body: unknown): Promise<boolean> {
  const { data: row, error } = await db.from('ai_calls').select('provider').eq('id', call).eq('result_key', key).maybeSingle()
  if (error) throw error
  const result = row && PROVIDERS[row.provider as CallOrder['provider']].readResult(body)
  if (!result) return false
  const { error: failed } = await finish(db, call, key, result)
  if (failed) throw failed
  return true
}

/** A page where somebody fills a balance. */
export async function openRecharge(
  db: SupabaseClient,
  { accountId = null, agencyId = null, amount, userId, backUrl }: { accountId?: string | null; agencyId?: string | null; amount: number; userId: string; backUrl: string },
): Promise<string> {
  const wallet = await db.rpc('call_wallet', { p_account: accountId, p_agency: agencyId })
  if (wallet.error) throw wallet.error
  const { data, error } = await db.from('call_recharges').insert({ wallet_id: wallet.data, amount, created_by: userId }).select('id').single()
  if (error) throw error
  return (await createPaymentLink(data.id, amount, getT('Api.calling')('payFor'), backUrl)).short_url
}

/** Midnight in India at the start of this month. */
export const monthStart = () => new Date(`${periodDays('month', zonedDayKey(new Date(), 'Asia/Kolkata')).from}T00:00:00+05:30`).toISOString()

export interface CallTotals { account_id: string; agency_id: string | null; calls: number; minutes: number; charge: number; agency_charge: number; cost: number }
/** This month by client; without an agency those of everybody. */
export async function callTotals(db: SupabaseClient, agencyId: string | null): Promise<CallTotals[]> {
  const { data, error } = await db.rpc('call_totals', { p_agency: agencyId, p_from: monthStart() })
  if (error) throw error
  return data as CallTotals[]
}
