import type { SupabaseClient } from '@supabase/supabase-js'

import { zonedDayKey } from '@/lib/ai/usage-days'
import { getT } from '@/lib/i18n/translate'
import { createPaymentLink } from './razorpay'
import { periodDays } from './spend'

/** One line of a bill, see ai_bill_lines() in migration 200. */
export interface BillLine {
  part: 'ai' | 'calling'
  /** What the AI was used for, or the calling model. On an agency's bill: the client. */
  kind: string
  /** Times used, or minutes. */
  count: number
  tokens: number
  cost: number
}

export interface Bill {
  id: string
  account_id: string | null
  agency_id: string | null
  /** Its first day. */
  month: string
  lines: BillLine[]
  chatbot: number
  calling: number
  credit: number
  due: number
  paid_at: string | null
  paid_how: 'online' | 'hand' | 'credit' | null
  created_at: string
}

const COLUMNS = 'id, account_id, agency_id, month, lines, chatbot, calling, credit, due, paid_at, paid_how, created_at'

/** Newest first. Of these clients, or of these agencies. */
export async function loadBills(db: SupabaseClient, by: { accounts: string[] } | { agencies: string[] }, limit = 24): Promise<Bill[]> {
  const [column, ids] = 'accounts' in by ? ['account_id', by.accounts] : ['agency_id', by.agencies]
  if (ids.length === 0) return []
  const { data, error } = await db.from('ai_bills').select(COLUMNS).in(column, ids).order('month', { ascending: false }).order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  return data as Bill[]
}

/** The first day of this month, in India or for one account. */
export const thisMonth = (zone = 'Asia/Kolkata') => periodDays('month', zonedDayKey(new Date(), zone)).from

export interface UsedLine extends BillLine {
  account_id: string
  agency_cost: number
}
/** What will be on the next bills, until now. */
export async function usedSoFar(db: SupabaseClient, accounts: string[], month = thisMonth()): Promise<UsedLine[]> {
  if (accounts.length === 0) return []
  const { data, error } = await db.rpc('ai_bill_lines', { p_accounts: accounts, p_month: month })
  if (error) throw error
  return data as UsedLine[]
}

/** The page where a bill is paid; made once, because Razorpay takes a reference only once. */
export async function payPage(db: SupabaseClient, bill: Bill, backUrl: string): Promise<string> {
  const { data, error } = await db.from('ai_bills').select('pay_url').eq('id', bill.id).single()
  if (error) throw error
  if (data.pay_url) return data.pay_url
  const { short_url } = await createPaymentLink(bill.id, bill.due, getT('Api.billing')('payFor', { month: bill.month.slice(0, 7) }), backUrl)
  const { error: kept } = await db.from('ai_bills').update({ pay_url: short_url }).eq('id', bill.id)
  if (kept) throw kept
  return short_url
}

/** Paid some other way, or taken back. One paid online stays paid. */
export async function markPaid(db: SupabaseClient, billId: string, paid: boolean, by: string): Promise<boolean> {
  const { data, error } = await db
    .from('ai_bills')
    .update(paid ? { paid_at: new Date().toISOString(), paid_how: 'hand', noted_by: by } : { paid_at: null, paid_how: null, noted_by: null })
    .eq('id', billId)
    .or(paid ? 'paid_at.is.null' : 'paid_how.eq.hand')
    .select('id')
  if (error) throw error
  return data.length > 0
}
