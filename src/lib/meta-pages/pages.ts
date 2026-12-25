import type { SupabaseClient } from '@supabase/supabase-js'

import type { DripMessage } from '@/lib/drip/message'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { readRules, type FormRules, type GiveTo } from './rules'

/** A Facebook Page the CRM works with (migrations 103, 104 and 130). */
export interface MetaPage {
  id: string
  account_id: string
  page_id: string
  name: string
  leads_on: boolean
  leads_since: string | null
  leads_read_at: string | null
  leads_problem: string | null
  first_message: DripMessage | null
  instagram_id: string | null
  instagram_username: string | null
  messages_on: boolean
  comments_on: boolean
  ai_on: boolean
  messages_problem: string | null
  // Migration 130
  check_minutes: number
  leads_tried_at: string | null
  leads_failing_since: string | null
  instant_problem: string | null
  connected_at: string | null
  tell_stop: boolean
  tell_who: 'admins' | 'owner' | 'team'
  quiet_hours: number
  stop_told_at: string | null
  quiet_told_at: string | null
  quiet_checked_at: string | null
  new_forms_on: boolean
  comments_problem: string | null
  instagram_on: boolean
  chats_to: GiveTo
  reply_on: boolean
  reply_day: string
  reply_night: string
  stop_on: boolean
  stop_words: string[] | null
  stop_reply: string | null
}

/** One lead form of a Page, and what happens to its leads. */
export interface MetaForm {
  id: string
  account_id: string
  page_id: string
  form_id: string
  name: string
  status: string | null
  questions: { key: string; label: string }[]
  has_consent: boolean
  is_on: boolean
  on_since: string | null
  rules: FormRules
}

/** Meta's own words where there are some: they say what to correct. */
export const reasonOf = (err: unknown): string =>
  err instanceof MetaApiError ? (err.details ?? err.message) : err instanceof Error ? err.message : String(err)

/** Every Page the token was given. */
export async function listPages(token: string): Promise<{ page_id: string; name: string }[]> {
  return (await all<{ id: string; name: string }>(token, 'me/accounts?fields=id,name&limit=100'))
    .map((page) => ({ page_id: page.id, name: page.name }))
}

/** Leads and messages of a Page are only given to the Page's own token. */
export async function pageToken(token: string, pageId: string): Promise<string> {
  const page = await metaCall(token, `${pageId}?fields=access_token`)
  if (typeof page.access_token !== 'string') throw new Error('Meta gave no access to this Page')
  return page.access_token
}

/** Every page of a list, up to a limit no real account reaches. */
export async function all<T>(token: string, path: string): Promise<T[]> {
  const rows: T[] = []
  let after: string | undefined
  for (let i = 0; i < 100; i++) {
    const answer = await metaCall(token, after ? `${path}&after=${encodeURIComponent(after)}` : path) as {
      data?: T[]
      paging?: { next?: string; cursors?: { after?: string } }
    }
    rows.push(...(answer.data ?? []))
    after = answer.paging?.next ? answer.paging.cursors?.after : undefined
    if (!after) break
  }
  return rows
}

export async function savedPages(db: SupabaseClient, accountId: string): Promise<MetaPage[]> {
  const { data, error } = await db.from('meta_pages').select('*').eq('account_id', accountId).order('created_at')
  if (error) throw new Error(error.message)
  return data as MetaPage[]
}

export async function savedForms(db: SupabaseClient, page: Pick<MetaPage, 'account_id' | 'page_id'>): Promise<MetaForm[]> {
  const { data, error } = await db.from('meta_forms').select('*')
    .eq('account_id', page.account_id).eq('page_id', page.page_id).order('created_at', { ascending: false }).order('name')
  if (error) throw new Error(error.message)
  return data.map((form) => ({ ...form, rules: readRules(form.rules) }))
}
