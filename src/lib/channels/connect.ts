import type { SupabaseClient } from '@supabase/supabase-js'

import { pageToken, reasonOf, type MetaPage } from '@/lib/meta-pages/pages'
import { decrypt } from '@/lib/whatsapp/encryption'
import { inspectAppSecretAndToken, subscribeAppWebhook } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature'

/** The parts of the connection that can work, or not, on their own. */
export type Part = 'page' | 'instagram' | 'leads' | 'access' | 'messages' | 'comments' | 'token'

/** What the token must be allowed to do for each part. */
export function neededPermissions(part: Part, hasInstagram: boolean): string[] {
  switch (part) {
    case 'leads': return ['leads_retrieval', 'pages_manage_metadata']
    case 'messages': return ['pages_manage_metadata', 'pages_messaging', ...(hasInstagram ? ['instagram_basic', 'instagram_manage_messages'] : [])]
    case 'comments': return ['pages_manage_metadata', 'pages_read_user_content', 'pages_manage_engagement', ...(hasInstagram ? ['instagram_basic', 'instagram_manage_comments'] : [])]
    default: return []
  }
}

/** What Meta is asked to send for each part. */
const PAGE_FIELDS = {
  leads: ['leadgen'],
  messages: ['messages', 'messaging_postbacks', 'message_echoes', 'message_deliveries', 'message_reads'],
  comments: ['feed'],
}
const INSTAGRAM_FIELDS = { messages: ['messages', 'messaging_postbacks', 'messaging_seen'], comments: ['comments'] }

interface App { id: string; secret: string; verifyToken: string | null }

/** The Meta app behind the account's token, with its secret. */
async function appOf(db: SupabaseClient, accountId: string, token: string): Promise<App | null> {
  const [{ data: own }, { data: config }] = await Promise.all([
    db.from('account_meta_app_secrets').select('meta_app_secret').eq('account_id', accountId).maybeSingle(),
    db.from('whatsapp_config').select('verify_token').eq('account_id', accountId).maybeSingle(),
  ])
  const secrets = own ? [decrypt(own.meta_app_secret)] : parseAppSecrets(process.env.META_APP_SECRET)
  for (const secret of secrets) {
    const { ownership, tokenAppId } = await inspectAppSecretAndToken({ accessToken: token, appSecret: secret })
    if (ownership === 'owner' && tokenAppId) {
      return { id: tokenAppId, secret, verifyToken: config?.verify_token ? decrypt(config.verify_token) : null }
    }
  }
  return null
}

interface Subscription { object: string; callback_url: string; fields?: { name: string }[] }

/** Tells the app where to send Page or Instagram events. Another address is never replaced. */
async function pointAppHere(app: App, callbackUrl: string, object: 'page' | 'instagram', fields: string[]): Promise<void> {
  const { data } = await metaCall(`${app.id}|${app.secret}`, `${app.id}/subscriptions`) as { data?: Subscription[] }
  const now = data?.find((s) => s.object === object)
  if (now && new URL(now.callback_url).host !== new URL(callbackUrl).host) {
    throw new Error(`Your Meta app already sends its ${object} events to ${now.callback_url}. In the app's Webhooks page, change that address to ${callbackUrl}`)
  }
  const had = now?.fields?.map((f) => f.name) ?? []
  if (now && fields.every((field) => had.includes(field))) return
  if (!app.verifyToken) throw new Error('The webhook verify token is missing. Save one in Settings > WhatsApp first.')
  await subscribeAppWebhook({
    appId: app.id, appSecret: app.secret, callbackUrl, verifyToken: app.verifyToken,
    object, fields: [...new Set([...had, ...fields])],
  })
}

export interface PartState {
  part: Part
  ok: boolean
  /** Permissions the token lacks. */
  missing: string[]
  /** In Meta's words, when it is something else. */
  reason: string | null
}

export interface Connection {
  parts: PartState[]
  /** What to save on the Page. */
  values: Pick<MetaPage, 'instagram_id' | 'instagram_username' | 'instant_problem' | 'messages_problem' | 'comments_problem' | 'connected_at'>
}

/** Checks each part, and asks Meta to send what is switched on and allowed. One that fails does not stop the others. */
export async function connectPage(
  db: SupabaseClient,
  page: MetaPage,
  token: string,
  callbackUrl: string,
): Promise<Connection> {
  const parts = new Map<Part, PartState>()
  const set = (part: Part, reason: string | null, missing: string[] = []) =>
    parts.set(part, { part, ok: !reason && !missing.length, missing, reason })
  const values: Connection['values'] = {
    instagram_id: page.instagram_id, instagram_username: page.instagram_username,
    instant_problem: null, messages_problem: null, comments_problem: null, connected_at: new Date().toISOString(),
  }
  const wanted = {
    leads: page.leads_on,
    messages: page.messages_on || page.instagram_on,
    comments: page.comments_on,
  }
  const kinds = ['leads', 'messages', 'comments'] as const

  try {
    const own = await pageToken(token, page.page_id)
    set('page', null)
    try {
      const found = await metaCall(own, `${page.page_id}?fields=instagram_business_account{id,username}`)
      const instagram = found.instagram_business_account as { id?: string; username?: string } | undefined
      values.instagram_id = instagram?.id ?? null
      values.instagram_username = instagram?.username ?? null
      set('instagram', instagram?.id ? null : 'none')
    } catch (err) {
      set('instagram', reasonOf(err))
    }
    const hasInstagram = Boolean(values.instagram_id)
    await metaCall(own, `${page.page_id}/leadgen_forms?fields=id,leads.limit(1){id}&limit=1`)
      .then(() => set('access', null), (err) => set('access', reasonOf(err)))

    const app = await appOf(db, page.account_id, token)
    if (!app) throw new Error('The secret of your Meta app is missing or belongs to another app. Add it in Settings > WhatsApp.')
    const { data } = await metaCall(`${app.id}|${app.secret}`, `debug_token?input_token=${encodeURIComponent(token)}`) as { data?: { scopes?: string[]; expires_at?: number } }
    set('token', data?.expires_at ? new Date(data.expires_at * 1000).toISOString() : null)
    for (const kind of kinds) {
      // Messenger alone asks for nothing of Instagram.
      const instagramToo = hasInstagram && !(kind === 'messages' && page.messages_on && !page.instagram_on)
      set(kind, null, neededPermissions(kind, instagramToo).filter((p) => !data?.scopes?.includes(p)))
    }

    const able = kinds.filter((kind) => wanted[kind] && parts.get(kind)!.ok)
    if (able.length) {
      const now = await metaCall(own, `${page.page_id}/subscribed_apps`) as { data?: { id: string; subscribed_fields?: string[] }[] }
      let had = now.data?.find((a) => a.id === app.id)?.subscribed_fields ?? []
      // One after the other: Meta refuses the whole list for one field it does not allow.
      for (const kind of able) {
        try {
          const fields = [...new Set([...had, ...PAGE_FIELDS[kind]])]
          await metaCall(own, `${page.page_id}/subscribed_apps`, 'POST', { subscribed_fields: fields.join(',') })
          had = fields
          await pointAppHere(app, callbackUrl, 'page', PAGE_FIELDS[kind])
          if (hasInstagram && (kind === 'comments' || (kind === 'messages' && page.instagram_on))) {
            await pointAppHere(app, callbackUrl, 'instagram', INSTAGRAM_FIELDS[kind])
          }
        } catch (err) {
          set(kind, reasonOf(err))
        }
      }
    }
  } catch (err) {
    const reason = reasonOf(err)
    if (!parts.has('page')) set('page', reason)
    for (const kind of kinds) if (!parts.has(kind)) set(kind, reason)
  }
  const problemOf = (kind: (typeof kinds)[number]) => {
    const state = parts.get(kind)!
    if (!wanted[kind] || state.ok) return null
    return state.reason ?? `The CRM's Meta token is not allowed to do this yet. Add: ${state.missing.join(', ')}`
  }
  values.instant_problem = problemOf('leads')
  values.messages_problem = problemOf('messages')
  values.comments_problem = problemOf('comments')
  for (const problem of new Set([values.instant_problem, values.messages_problem, values.comments_problem])) {
    if (problem) console.error(`[channels] page ${page.page_id}:`, problem)
  }
  return { parts: [...parts.values()], values }
}
