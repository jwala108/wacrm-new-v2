import type { SupabaseClient } from '@supabase/supabase-js'

import { pageToken, type MetaPage } from '@/lib/meta-pages/pages'
import { decrypt } from '@/lib/whatsapp/encryption'
import { inspectAppSecretAndToken, MetaApiError, subscribeAppWebhook } from '@/lib/whatsapp/meta-api'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature'

type Wanted = Pick<MetaPage, 'messages_on' | 'comments_on' | 'leads_on'>

/** What the token must be allowed to do for what is switched on. */
export function neededPermissions({ messages_on, comments_on }: Wanted, hasInstagram: boolean): string[] {
  const needed = ['pages_manage_metadata']
  if (messages_on) needed.push('pages_messaging')
  if (comments_on) needed.push('pages_read_user_content', 'pages_manage_engagement')
  if (hasInstagram) {
    needed.push('instagram_basic')
    if (messages_on) needed.push('instagram_manage_messages')
    if (comments_on) needed.push('instagram_manage_comments')
  }
  return needed
}

/** The Page sends its events only to apps that ask for them. */
function pageFields({ messages_on, comments_on, leads_on }: Wanted): string[] {
  return [
    ...(messages_on ? ['messages', 'messaging_postbacks', 'message_echoes'] : []),
    ...(comments_on ? ['feed'] : []),
    ...(leads_on ? ['leadgen'] : []),
  ]
}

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

/** Tells the app where to send Page and Instagram events. Another address is never replaced. */
async function pointAppHere(app: App, callbackUrl: string, wanted: Record<string, string[]>): Promise<void> {
  const { data } = await metaCall(`${app.id}|${app.secret}`, `${app.id}/subscriptions`) as { data?: Subscription[] }
  for (const [object, fields] of Object.entries(wanted)) {
    const now = data?.find((s) => s.object === object)
    if (now && new URL(now.callback_url).host !== new URL(callbackUrl).host) {
      throw new Error(`Your Meta app already sends its ${object} events to ${now.callback_url}. In the app's Webhooks page, change that address to ${callbackUrl}`)
    }
    const had = now?.fields?.map((f) => f.name) ?? []
    if (now && fields.every((field) => had.includes(field))) continue
    if (!app.verifyToken) throw new Error('The webhook verify token is missing. Save one in Settings > WhatsApp first.')
    await subscribeAppWebhook({
      appId: app.id, appSecret: app.secret, callbackUrl, verifyToken: app.verifyToken,
      object, fields: [...new Set([...had, ...fields])],
    })
  }
}

export interface Connected { instagram_id: string | null; instagram_username: string | null; messages_problem: string | null }

/** Asks Meta to send what is switched on. Says what is missing instead of failing. */
export async function connectPage(
  db: SupabaseClient,
  page: MetaPage,
  token: string,
  callbackUrl: string,
): Promise<Connected> {
  let instagram: { id?: string; username?: string } = {
    id: page.instagram_id ?? undefined, username: page.instagram_username ?? undefined,
  }
  let problem: string | null = null
  try {
    const own = await pageToken(token, page.page_id)
    const found = await metaCall(own, `${page.page_id}?fields=instagram_business_account{id,username}`)
    instagram = (found.instagram_business_account as typeof instagram | undefined) ?? {}

    const app = await appOf(db, page.account_id, token)
    if (!app) throw new Error('The secret of your Meta app is missing or belongs to another app. Add it in Settings > WhatsApp.')
    const { data } = await metaCall(`${app.id}|${app.secret}`, `debug_token?input_token=${encodeURIComponent(token)}`) as { data?: { scopes?: string[] } }
    const missing = neededPermissions(page, Boolean(instagram.id)).filter((p) => !data?.scopes?.includes(p))
    if (missing.length) throw new Error(`The CRM's Meta token is not allowed to do this yet. Add: ${missing.join(', ')}`)

    const now = await metaCall(own, `${page.page_id}/subscribed_apps`) as { data?: { id: string; subscribed_fields?: string[] }[] }
    const had = now.data?.find((a) => a.id === app.id)?.subscribed_fields ?? []
    const fields = pageFields(page)
    await metaCall(own, `${page.page_id}/subscribed_apps`, 'POST', { subscribed_fields: [...new Set([...had, ...fields])].join(',') })
    await pointAppHere(app, callbackUrl, {
      page: fields,
      ...(instagram.id ? {
        instagram: [...(page.messages_on ? ['messages', 'messaging_postbacks'] : []), ...(page.comments_on ? ['comments'] : [])],
      } : {}),
    })
  } catch (err) {
    problem = err instanceof MetaApiError ? (err.details ?? err.message) : err instanceof Error ? err.message : String(err)
    console.error(`[channels] page ${page.page_id}:`, problem)
  }
  return { instagram_id: instagram.id ?? null, instagram_username: instagram.username ?? null, messages_problem: problem }
}
