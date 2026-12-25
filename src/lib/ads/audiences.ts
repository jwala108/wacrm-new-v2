import { createHash, randomInt } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { fetchAllPages } from '@/lib/supabase/paged-query'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { meta, type AdAccount } from './control'
import { getMetaTimeZone } from './meta-ads'

export interface Audience {
  id: string
  meta_id: string
  name: string
  stage_ids: string[]
  people: number
  sent_at: string | null
  error: string | null
  similar_id: string | null
}
export const AUDIENCE_COLUMNS = 'id, meta_id, name, stage_ids, people, sent_at, error, similar_id'

/** Meta builds a list of similar people from at least this many. */
export const SIMILAR_FROM = 100
/** Meta's limit for one call. */
const BATCH = 10_000

/** Everybody in the stages who may be sent: nobody who asked to stop, is blocked or in the trash. */
export async function audiencePhones(db: SupabaseClient, accountId: string, stageIds: string[]): Promise<string[]> {
  const rows = await fetchAllPages<{ phone_normalized: string }>((from, to) =>
    db.from('contacts').select('phone_normalized')
      .eq('account_id', accountId).in('lead_stage_id', stageIds)
      .is('deleted_at', null).is('opted_out_at', null).is('blocked_at', null)
      .neq('phone_normalized', '').order('id').range(from, to),
  )
  return [...new Set(rows.map((r) => r.phone_normalized))]
}

export const hashPhone = (digits: string) => createHash('sha256').update(digits).digest('hex')

/** Meta's list becomes exactly these people. They are scrambled before they leave. */
export async function replacePeople(token: string, metaId: string, phones: string[]): Promise<void> {
  // Meta takes no empty list. A number nobody has empties it.
  const data = (phones.length ? phones : ['0']).map((p) => [hashPhone(p)])
  const session_id = randomInt(1, 2 ** 47)
  for (let i = 0; i < data.length; i += BATCH) {
    await meta(`${metaId}/usersreplace`, token, {
      session: JSON.stringify({
        session_id, batch_seq: i / BATCH + 1, last_batch_flag: i + BATCH >= data.length, estimated_num_total: data.length,
      }),
      payload: JSON.stringify({ schema: ['PHONE'], data: data.slice(i, i + BATCH) }),
    }, 'POST')
  }
}

export async function createAudience(account: AdAccount, token: string, name: string): Promise<string> {
  const made = await meta<{ id: string }>(`act_${account.id}/customaudiences`, token, {
    name, subtype: 'CUSTOM', customer_file_source: 'USER_PROVIDED_ONLY',
  }, 'POST')
  return made.id
}

export async function createSimilar(account: AdAccount, token: string, from: Audience): Promise<string> {
  const made = await meta<{ id: string }>(`act_${account.id}/customaudiences`, token, {
    name: `Similar to ${from.name}`, subtype: 'LOOKALIKE', origin_audience_id: from.meta_id, lookalike_spec: JSON.stringify({ ratio: 0.01 }),
  }, 'POST')
  return made.id
}

export const deleteAudience = (token: string, metaId: string) => meta(metaId, token, {}, 'DELETE')

/** Sends the people of one list and notes how that went. */
export async function sendAudience(db: SupabaseClient, accountId: string, token: string, audience: Audience): Promise<Audience> {
  let result: Pick<Audience, 'error'> & Partial<Audience>
  try {
    const phones = await audiencePhones(db, accountId, audience.stage_ids)
    await replacePeople(token, audience.meta_id, phones)
    result = { people: phones.length, sent_at: new Date().toISOString(), error: null }
  } catch (err) {
    console.error('[ads/audiences] sending failed:', err instanceof Error ? err.message : err)
    result = { error: (err instanceof MetaApiError && (err.details ?? err.message)) || 'failed' }
  }
  const { data, error } = await db.from('ad_audiences').update(result).eq('id', audience.id).select(AUDIENCE_COLUMNS).single()
  if (error) throw new Error(error.message)
  return data as Audience
}

/** True once a day, from 2:00 at night in the ad account's zone. A failed sending stays due. */
export function dueTonight(sentAt: string | null, now: number, zone: string): boolean {
  const night = (at: number) => new Date(at - 2 * 3_600_000).toLocaleDateString('en-CA', { timeZone: zone })
  return sentAt === null || night(Date.parse(sentAt)) !== night(now)
}

export async function sendDueAudiences(db: SupabaseClient, accountId: string, account: AdAccount, token: string): Promise<void> {
  const { data, error } = await db.from('ad_audiences').select(AUDIENCE_COLUMNS).eq('account_id', accountId).eq('ad_account_id', account.id)
  if (error) throw new Error(error.message)
  if (!data.length) return
  const zone = (await getMetaTimeZone(account.id, token)) ?? 'UTC'
  for (const audience of data as Audience[]) {
    if (dueTonight(audience.sent_at, Date.now(), zone)) await sendAudience(db, accountId, token, audience)
  }
}
