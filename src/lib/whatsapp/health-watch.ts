import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from './encryption'
import { getMessagingHealth, getSubscribedApps, MetaApiError, type MessagingHealth } from './meta-api'

export type StopReason = 'token' | 'access' | 'payment' | 'blocked' | 'unsubscribed' | 'silent' | 'unreachable'

/** `reason` null: it works. */
export interface Seen {
  reason: StopReason | null
  /** Meta's own words. */
  detail?: string | null
}

const MINUTE = 60_000
/** Two looks in a row, so that one bad answer from Meta wakes nobody. */
const SURE_MS = 4 * MINUTE
/** Meta being down for a moment is common, and mends itself. */
const SURE_UNREACHABLE_MS = 14 * MINUTE
const REMIND_MS = 24 * 60 * MINUTE

/** Undefined when the answer says nothing about the number, such as too many requests. */
export function reasonFromError(err: unknown): Seen | undefined {
  // No answer at all: network, or the time ran out.
  if (!(err instanceof MetaApiError)) return { reason: 'unreachable' }
  const { code, subcode, message: detail } = err
  if (code === 190 || (code === null && err.type === 'OAuthException')) return { reason: 'token', detail }
  if (code === 131031 || code === 368) return { reason: 'blocked', detail }
  // 100 alone is a bad request of ours; with 33 Meta hides the number from this token.
  if (code === 10 || code === 33 || code === 131005 || (code === 100 && subcode === 33) || (code !== null && code >= 200 && code < 300)) {
    return { reason: 'access', detail }
  }
  return err.httpStatus >= 500 ? { reason: 'unreachable', detail } : undefined
}

/**
 * Goes by each part's own `can_send_message`: the overall one also says
 * BLOCKED when only calls are not set up.
 */
export function reasonFromHealth(health: MessagingHealth): Seen {
  const blocked = health.entities?.filter((e) => e.can_send_message === 'BLOCKED') ?? []
  if (!blocked.length) return { reason: null }
  const errors = blocked.flatMap((e) => e.errors ?? [])
  const payment = errors.find((e) => e.error_code === 141006 || /payment/i.test(e.error_description ?? ''))
  const error = payment ?? errors[0]
  return {
    reason: payment ? 'payment' : 'blocked',
    detail: [error?.error_description, error?.possible_solution].filter(Boolean).join(' ') || null,
  }
}

export interface HealthState {
  health_seen: string | null
  health_seen_at: string | null
  health_told: string | null
  health_told_at: string | null
}

/** What to remember after a look, and what to say, if anything. */
export function nextHealth(
  state: HealthState,
  reason: StopReason | null,
  now: number,
): { state: HealthState; say: StopReason | 'back' | null } {
  const same = state.health_seen === reason && state.health_seen_at !== null
  const iso = new Date(now).toISOString()
  // Field by field: `state` may be a whole row, and this is written back.
  const next: HealthState = {
    health_seen: reason,
    health_seen_at: same ? state.health_seen_at : iso,
    health_told: state.health_told,
    health_told_at: state.health_told_at,
  }
  const lasted = now - Date.parse(next.health_seen_at!)
  if (lasted < (reason === 'unreachable' ? SURE_UNREACHABLE_MS : SURE_MS)) return { state: next, say: null }

  if (reason === null) {
    if (state.health_told === null) return { state: next, say: null }
    return { state: { ...next, health_told: null, health_told_at: null }, say: 'back' }
  }
  const told = state.health_told === reason && now - Date.parse(state.health_told_at ?? '') < REMIND_MS
  if (told) return { state: next, say: null }
  return { state: { ...next, health_told: reason, health_told_at: iso }, say: reason }
}

interface ConfigRow extends HealthState {
  id: string
  account_id: string
  phone_number_id: string
  waba_id: string | null
  access_token: string
  health_checked_at: string | null
}

async function look(db: SupabaseClient, config: ConfigRow): Promise<Seen | undefined> {
  let accessToken: string
  try {
    accessToken = decrypt(config.access_token)
  } catch {
    return { reason: 'token' }
  }
  try {
    const seen = reasonFromHealth(await getMessagingHealth({ phoneNumberId: config.phone_number_id, accessToken }))
    if (seen.reason) return seen
    // A token that may not read this list can still send.
    const apps = config.waba_id
      ? await getSubscribedApps({ wabaId: config.waba_id, accessToken, signal: AbortSignal.timeout(15_000) }).catch(() => null)
      : null
    if (apps?.length === 0) return { reason: 'unsubscribed' }
  } catch (err) {
    return reasonFromError(err)
  }
  // The first look has nothing to compare with yet.
  if (!config.health_checked_at) return { reason: null }
  const { data, error } = await db.rpc('whatsapp_silent', { p_account_id: config.account_id })
  if (error) throw new Error(error.message)
  return { reason: data ? 'silent' : null }
}

/** An agency that hides the WhatsApp page from its client has to put it right, so it hears it too, in its own CRM. */
async function agencyToTell(db: SupabaseClient, accountId: string): Promise<{ account_id: string; user_id: string; body: string }[]> {
  const { data: hidden } = await db.from('hidden_parts').select('account_id')
    .eq('account_id', accountId).eq('scope', 'agency').contains('parts', ['settings.whatsapp']).maybeSingle()
  if (!hidden) return []
  const { data: account } = await db.from('accounts').select('name, agency_id').eq('id', accountId).maybeSingle()
  if (!account?.agency_id) return []
  const { data: members } = await db.from('agency_members').select('user_id').eq('agency_id', account.agency_id).neq('role', 'staff')
  const { data: homes } = await db.from('profiles').select('user_id, account_id').in('user_id', (members ?? []).map((m) => m.user_id)).neq('account_id', accountId)
  return (homes ?? []).map((h) => ({ account_id: h.account_id, user_id: h.user_id, body: account.name }))
}

/** One line for the owner and every admin; the database turns it into a push. */
async function tell(db: SupabaseClient, accountId: string, alert: StopReason | 'back'): Promise<void> {
  const { data: people, error } = await db
    .from('profiles').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin']).is('blocked_at', null)
  if (error) throw new Error(error.message)
  const agency = await agencyToTell(db, accountId)
  if (!people.length && !agency.length) return
  const { error: failed } = await db.from('notifications').insert(
    [...people.map((p) => ({ account_id: accountId, user_id: p.user_id as string, body: null as string | null })), ...agency].map((row) => ({
      ...row,
      type: 'needs_you',
      whatsapp_alert: alert,
      // Stored in English; people see a translation.
      title: alert === 'back' ? 'WhatsApp works again' : 'WhatsApp has stopped',
    })),
  )
  if (failed) throw new Error(failed.message)
}

async function watchOne(db: SupabaseClient, config: ConfigRow): Promise<void> {
  const seen = await look(db, config)
  if (!seen) return
  const now = Date.now()
  const { state, say } = nextHealth(config, seen.reason, now)
  // Saved first: telling first and failing to save would alert every 5 minutes.
  const { error } = await db.from('whatsapp_config').update({
    ...state,
    health_detail: seen.reason ? (seen.detail?.slice(0, 500) ?? null) : null,
    health_checked_at: new Date(now).toISOString(),
    // Messages sent before the CRM kept this time would look unanswered.
    ...(config.health_checked_at ? {} : { last_webhook_at: new Date(now).toISOString() }),
  }).eq('id', config.id)
  if (error) throw new Error(error.message)
  if (!say) return
  try {
    await tell(db, config.account_id, say)
  } catch (err) {
    // Nobody heard it: the next look tries again.
    await db.from('whatsapp_config')
      .update({ health_told: config.health_told, health_told_at: config.health_told_at }).eq('id', config.id)
    throw err
  }
}

/** Every number in use. One that was told about stays watched until it is back. */
export async function watchWhatsApp(db: SupabaseClient): Promise<void> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, account_id, phone_number_id, waba_id, access_token, health_checked_at, health_seen, health_seen_at, health_told, health_told_at, accounts!inner(disabled_at)')
    .or('status.eq.connected,health_told.not.is.null')
    .is('accounts.disabled_at', null)
  if (error) return console.error('[whatsapp/health-watch] numbers:', error.message)
  const done = await Promise.allSettled((data as unknown as ConfigRow[]).map((config) => watchOne(db, config)))
  for (const d of done) if (d.status === 'rejected') console.error('[whatsapp/health-watch] failed for one number:', d.reason)
}

/** Keep the time of Meta's last delivery, to the minute. */
export async function noteWebhook(
  db: SupabaseClient,
  config: { id: string; last_webhook_at?: string | null },
): Promise<void> {
  if (!config.last_webhook_at || Date.now() - Date.parse(config.last_webhook_at) < MINUTE) return
  const { error } = await db.from('whatsapp_config').update({ last_webhook_at: new Date().toISOString() }).eq('id', config.id)
  if (error) console.error('[whatsapp/health-watch] webhook time:', error.message)
}
