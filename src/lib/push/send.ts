import type { SupabaseClient } from '@supabase/supabase-js'
import { generateVAPIDKeys, sendNotification } from 'web-push'

import { brandOf, type RawBrand } from '@/lib/brand/brand'
import { getT } from '@/lib/i18n/translate'
import { isPageNews, notificationText } from '@/lib/notifications/notification-text'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import type { Notification } from '@/types'
import { isPushEndpoint } from './endpoint'

export type PushKind = 'handover' | 'assigned' | 'task_due' | 'every_message' | 'whatsapp'

const DEFAULTS: Record<PushKind, boolean> = {
  handover: true,
  assigned: true,
  task_due: true,
  every_message: false,
  whatsapp: true,
}

const KIND_OF: Record<Notification['type'], PushKind> = {
  ai_handover: 'handover',
  ai_failed: 'handover',
  conversation_assigned: 'assigned',
  task_assigned: 'assigned',
  task_due: 'task_due',
  needs_you: 'task_due',
  drip_problem: 'task_due',
  first_reply_problem: 'task_due',
  lead_given: 'assigned',
  lead_waiting: 'task_due',
  hot_lead: 'task_due',
  lead_transfer_ask: 'assigned',
  lead_transfer_no: 'assigned',
  leads_stopped: 'task_due',
  leads_quiet: 'task_due',
  lead_failed: 'task_due',
  form_new: 'task_due',
  leads_unmessaged: 'task_due',
  message_failed: 'task_due',
  features_changed: 'task_due',
  store_order: 'task_due',
  store_paid: 'task_due',
  store_problem: 'task_due',
}

interface VapidKeys {
  publicKey: string
  privateKey: string
  subject: string
}

/** The key pair that proves a push is ours. Made once, on first use. */
export async function vapidKeys(db: SupabaseClient): Promise<VapidKeys> {
  const read = async () => {
    const { data, error } = await db
      .from('app_runtime')
      .select('app_url, vapid_public_key, vapid_private_key')
      .single()
    if (error) throw new Error(`push keys: ${error.message}`)
    return data
  }
  let row = await read()
  if (!row.vapid_public_key) {
    const made = generateVAPIDKeys()
    // Two first uses at once: one pair wins, and both read that one back.
    await db
      .from('app_runtime')
      .update({
        vapid_public_key: made.publicKey,
        vapid_private_key: encrypt(made.privateKey),
      })
      .is('vapid_public_key', null)
    row = await read()
  }
  return {
    publicKey: row.vapid_public_key,
    privateKey: decrypt(row.vapid_private_key),
    // Apple refuses anything that is not a public address.
    subject: row.app_url?.startsWith('https://') ? row.app_url : 'https://github.com/web-push-libs',
  }
}

export interface PushMessage {
  title: string
  body?: string
  /** Page to open on a tap. */
  url: string
  /** A newer push with the same tag replaces the older one. */
  tag: string
}

/** Send to every device of these people, where they want this kind. Null: whatever they chose. */
export async function sendPush(
  db: SupabaseClient,
  userIds: string[],
  kind: PushKind | null,
  message: PushMessage,
): Promise<number> {
  if (userIds.length === 0) return 0
  const { data: devices, error } = await db
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth')
    .in('user_id', userIds)
  if (error) throw new Error(`push devices: ${error.message}`)
  if (!devices || devices.length === 0) return 0

  const { data: preferences } = await db.from('push_preferences').select('*').in('user_id', userIds)
  const wants = new Map((preferences ?? []).map((p) => [p.user_id as string, p]))
  const targets = devices.filter(
    (d) => (!kind || (wants.get(d.user_id)?.[kind] ?? DEFAULTS[kind])) && isPushEndpoint(d.endpoint),
  )
  if (targets.length === 0) return 0

  const { publicKey, privateKey, subject } = await vapidKeys(db)
  // The people of one alert are all in one account.
  const { data: person } = await db.from('profiles').select('account_id').eq('user_id', userIds[0]).maybeSingle()
  const { data: brand } = await db.rpc('account_brand', { p_account: person?.account_id })
  const icon = brandOf(brand as RawBrand | null).logo
  const payload = JSON.stringify({ ...message, ...(icon && { icon }) })
  const results = await Promise.all(
    targets.map(async (device) => {
      try {
        await sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          payload,
          {
            vapidDetails: { subject, publicKey, privateKey },
            TTL: 24 * 60 * 60,
            urgency: 'high',
            timeout: 10_000,
          },
        )
        return true
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        // The browser threw the subscription away.
        if (status === 404 || status === 410) {
          await db.from('push_subscriptions').delete().eq('id', device.id)
        } else {
          console.error('[push] send failed:', status ?? (err as Error).message)
        }
        return false
      }
    }),
  )
  return results.filter(Boolean).length
}

/** The push for one row of `notifications`. */
export async function pushNotification(db: SupabaseClient, notificationId: string): Promise<number> {
  const { data } = await db
    .from('notifications')
    .select('*')
    .eq('id', notificationId)
    .maybeSingle()
  const notification = data as Notification | null
  if (!notification) return 0

  const { actor_user_id: actorId, contact_id: contactId } = notification
  const actor = actorId
    ? (await db.from('profiles').select('full_name').eq('user_id', actorId).maybeSingle()).data
    : null
  const contact = contactId
    ? (await db.from('contacts').select('name, phone').eq('id', contactId).maybeSingle()).data
    : null
  const { title, body } = notificationText(
    notification,
    { actor: actor?.full_name, contact: contact?.name || contact?.phone },
    getT('Notifications'),
  )
  return sendPush(db, [notification.user_id], notification.whatsapp_alert ? 'whatsapp' : KIND_OF[notification.type], {
    title,
    body,
    url: notification.type.startsWith('store_')
      ? notification.type === 'store_problem' ? '/store?tab=settings' : `/store?q=${encodeURIComponent(notification.title.replace('#', ''))}`
      : notification.conversation_id
      ? `/inbox?c=${notification.conversation_id}`
      : notification.type === 'leads_unmessaged' || notification.type === 'message_failed'
        ? '/tasks?tab=unmessaged'
      : notification.type === 'features_changed'
        ? '/settings?tab=members'
      : isPageNews(notification.type)
        ? '/settings?tab=meta-pages'
      : notification.whatsapp_alert
        ? notification.body ? '/admin' : '/settings?tab=whatsapp'
      : notification.ad_alert
        ? notification.ad_alert === 'event_failed' ? '/settings?tab=ad-events' : '/ads'
      : notification.template_alert
        ? '/broadcasts/templates'
      : notification.spend_alert
        ? '/settings?tab=billing'
      : notification.type === 'needs_you'
        ? '/tasks?tab=needs-you'
      : notification.type === 'drip_problem'
        ? '/drip-campaigns'
      : notification.type === 'first_reply_problem'
        ? '/agents?tab=setup&section=first-reply'
        : notification.type.startsWith('lead_') || notification.type === 'hot_lead'
          ? '/contacts'
          : '/tasks',
    // The news that it is back takes the place of the news that it stopped.
    tag: notification.whatsapp_alert ? 'whatsapp' : notification.task_id ?? notification.conversation_id ?? notification.id,
  })
}

/** For people who want every customer message. Never throws. */
export async function pushInboundMessage(
  db: SupabaseClient,
  args: { conversationId: string; contactName: string; text: string },
): Promise<void> {
  try {
    const { data, error } = await db.rpc('people_to_push_message', {
      p_conversation_id: args.conversationId,
    })
    if (error) throw new Error(error.message)
    await sendPush(db, (data ?? []) as string[], 'every_message', {
      title: args.contactName,
      body: args.text.slice(0, 200),
      url: `/inbox?c=${args.conversationId}`,
      tag: args.conversationId,
    })
  } catch (err) {
    console.error('[push] inbound message:', err instanceof Error ? err.message : err)
  }
}
