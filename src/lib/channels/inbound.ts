import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'

import { isAccountBlocked } from '@/lib/admin/account-blocked'
import { metaToken } from '@/lib/ads/access'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { noteClosingMessage } from '@/lib/inbox/nothing-to-answer'
import { pauseForTeamReply } from '@/lib/ai/pause'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { OPTED_IN_REPLY, OPTED_OUT_REPLY, optOutIntent, setOptOut } from '@/lib/contacts/opt-out'
import { isUniqueViolation, restoreIfTrashed } from '@/lib/contacts/dedupe'
import { captureReferralSource } from '@/lib/contacts/referral-source'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { leadPhone } from '@/lib/meta-pages/lead'
import { pageToken, reasonOf, type MetaPage } from '@/lib/meta-pages/pages'
import { ownCallingCode, receiveLead } from '@/lib/meta-pages/sync-leads'
import { pushInboundMessage } from '@/lib/push/send'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { isSignedByAccountApp } from '@/lib/whatsapp/app-binding'
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import type { WebhookSigner } from '@/lib/whatsapp/webhook-signature'
import type { Contact, Conversation } from '@/types'
import { planCommentAnswer } from './comment-answers'
import { readEntry, type ChannelEvent, type MetaEntry, type PageChannel } from './events'
import { saveSent, sendOnChannel } from './send'

/** Our own answers come back from Meta, sometimes before they are saved here. */
const ECHO_WAIT_MS = 5000

interface Delivery { object?: unknown; entry?: unknown }

export const isPageDelivery = (body: Delivery) => body.object === 'page' || body.object === 'instagram'

export interface Desk {
  db: SupabaseClient
  page: MetaPage
  channel: PageChannel
  userId: string
  /** The Page's token, asked for once and only when needed. */
  token: () => Promise<string>
}

/** Messages, comments and form leads of the Pages in one delivery. */
export async function processPageDelivery(db: SupabaseClient, body: Delivery, signer: WebhookSigner): Promise<void> {
  const channel: PageChannel = body.object === 'instagram' ? 'instagram' : 'messenger'
  for (const entry of (Array.isArray(body.entry) ? body.entry : []) as MetaEntry[]) {
    const ownId = String(entry.id ?? '')
    const { data: page } = await db.from('meta_pages').select('*')
      .eq(channel === 'instagram' ? 'instagram_id' : 'page_id', ownId).maybeSingle<MetaPage>()
    if (!page) continue
    const { data: config } = await db.from('whatsapp_config').select('*').eq('account_id', page.account_id).maybeSingle()
    if (!config || !(await isSignedByAccountApp(db, config, signer))) continue

    const events = readEntry(channel, ownId, entry)
    if (page.leads_on) for (const lead of events.leads) await receiveLead(db, page, lead.id, lead.formId)
    const messagesOn = channel === 'instagram' ? page.instagram_on : page.messages_on
    if (!messagesOn && !page.comments_on) continue

    let token: Promise<string> | undefined
    const desk: Desk = {
      db, page, channel,
      userId: await resolveAuditUserId(db, page.account_id),
      token: () => (token ??= metaToken(db, page.account_id).then((own) => pageToken(own ?? '', page.page_id))),
    }
    const wanted = [...(messagesOn ? events.messages : []), ...(page.comments_on ? events.comments : [])]
    for (const event of wanted) {
      // One that fails must not take the others with it.
      try {
        await (event.ours ? saveOurs(desk, event) : receive(desk, event))
      } catch (err) {
        console.error(`[channels] ${channel} ${event.mid}:`, err instanceof Error ? err.message : err)
      }
    }
    for (const mid of events.deleted) await forget(desk, mid)
    for (const { person, status, until } of messagesOn ? events.seen : []) {
      const contact = await findContact(desk, person)
      if (contact) await db.rpc('mark_chat_seen', { p_account_id: page.account_id, p_contact_id: contact.id, p_status: status, p_until: until.toISOString() })
    }
  }
}

const idColumn = (channel: PageChannel) => (channel === 'instagram' ? 'instagram_id' : 'messenger_id')

async function findContact({ db, page, channel }: Desk, person: string): Promise<Contact | null> {
  const { data, error } = await db.from('contacts').select('*')
    .eq('account_id', page.account_id).eq(idColumn(channel), person).maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

/** Name and username as Meta tells them. It may refuse, the message still counts. */
async function whoIs(desk: Desk, event: ChannelEvent): Promise<{ name?: string; username?: string }> {
  if (event.name || event.username) return event
  try {
    const fields = desk.channel === 'instagram' ? 'name,username' : 'first_name,last_name'
    const who = await metaCall(await desk.token(), `${event.person}?fields=${fields}`) as Record<string, string | undefined>
    return { name: who.name || [who.first_name, who.last_name].filter(Boolean).join(' '), username: who.username }
  } catch (err) {
    console.warn('[channels] no profile:', err instanceof Error ? err.message : err)
    return {}
  }
}

async function findOrCreateContact(desk: Desk, event: ChannelEvent): Promise<Contact> {
  const { db, page, channel, userId } = desk
  const found = await findContact(desk, event.person!)
  if (found) {
    await restoreIfTrashed(db, found as never)
    return found
  }
  const { name, username } = await whoIs(desk, event)
  const { data, error } = await db.from('contacts').insert({
    account_id: page.account_id,
    user_id: userId,
    phone: '',
    name: name || (username ? `@${username}` : channel === 'instagram' ? 'Instagram user' : 'Facebook user'),
    [idColumn(channel)]: event.person,
    meta_page_id: page.page_id,
    instagram_username: channel === 'instagram' ? username : null,
    lead_source: channel,
  }).select('*').single()
  if (!error) return data
  // Two messages at once: the other one made the contact.
  const raced = isUniqueViolation(error) ? await findContact(desk, event.person!) : null
  if (raced) return raced
  throw new Error(error.message)
}

/** Meta's links to files stop working, so a copy is kept. */
async function keepFile({ db, page }: Desk, event: ChannelEvent, index: number): Promise<string> {
  const { url } = event.files[index]
  // Digits, as with WhatsApp: the name shown on download drops them.
  const mediaId = BigInt(`0x${createHash('sha256').update(`${event.mid}:${index}`).digest('hex').slice(0, 15)}`).toString().padStart(12, '0')
  return (await mirrorInboundMedia({ storage: db.storage, accountId: page.account_id, mediaId, downloadUrl: url })) ?? url
}

/** What a comment is about: a few words of the post, and the way there. */
async function aboutPost(desk: Desk, event: ChannelEvent): Promise<ChannelEvent['about']> {
  if (event.about?.kind !== 'comment' || !event.postId) return event.about
  try {
    const text = desk.channel === 'instagram' ? 'caption' : 'message'
    const link = desk.channel === 'instagram' ? 'permalink' : 'permalink_url'
    const post = await metaCall(await desk.token(), `${event.postId}?fields=${text},${link}`) as Record<string, string | undefined>
    return { ...event.about, post_url: post[link] ?? event.about.post_url, post_text: post[text]?.slice(0, 200) ?? null }
  } catch (err) {
    console.warn('[channels] no post:', err instanceof Error ? err.message : err)
    return event.about
  }
}

/** Saves the message, one row for each file. False when it was here already. */
export async function save(desk: Desk, conversationId: string, event: ChannelEvent, from: Record<string, unknown>): Promise<boolean> {
  const { db } = desk
  const { data: quoted } = event.replyTo
    ? await db.from('messages').select('id').eq('conversation_id', conversationId).eq('message_id', event.replyTo).maybeSingle()
    : { data: null }
  const about = await aboutPost(desk, event)
  const files = await Promise.all(event.files.map((_, i) => keepFile(desk, event, i)))
  const { data, error } = await db.from('messages').upsert(
    (files.length ? files : [null]).map((url, i) => ({
      conversation_id: conversationId,
      content_type: event.files[i]?.kind ?? 'text',
      content_text: i === 0 ? event.text : null,
      media_url: url,
      message_id: i === 0 ? event.mid : `${event.mid}:${i}`,
      about,
      created_at: new Date(event.at.getTime() + i).toISOString(),
      reply_to_message_id: quoted?.id ?? null,
      ...from,
    })),
    { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
  ).select('id')
  if (error) throw new Error(error.message)
  return data.length > 0
}

const preview = (event: ChannelEvent) => event.text || `[${event.files[0]?.kind ?? 'message'}]`

async function receive(desk: Desk, event: ChannelEvent): Promise<void> {
  const { db, page, channel, userId } = desk
  const accountId = page.account_id
  const contact = await findOrCreateContact(desk, event)
  if (event.referral && !contact.referral_source) {
    const ad = event.referral as { ad_id?: string; ads_context_data?: { ad_title?: string } }
    // Links with a "ref" come here too; only an ad has an id.
    if (ad.ad_id) {
      await captureReferralSource(db, contact.id, { source_type: 'ad', source_id: ad.ad_id, headline: ad.ads_context_data?.ad_title }, event.at.getTime() / 1000)
    }
  }

  const { id, created } = await findOrCreateConversationRow(db, accountId, contact.id, userId)
  const { data: conversation, error } = await db.from('conversations')
    .update({ channel, ...(created && !page.ai_on ? { ai_autoreply_disabled: true } : {}) })
    .eq('id', id).select('*').single<Conversation & { first_inbound_at: string | null }>()
  if (error) throw new Error(error.message)
  const blocked = await isAccountBlocked(db, accountId)
  if (created && !blocked) {
    await dispatchWebhookEvent(db, accountId, 'conversation.created', { conversation_id: id, contact_id: contact.id })
  }

  if (!(await save(desk, id, event, { sender_type: 'customer', status: 'delivered' }))) return

  const receivedAt = event.at.toISOString()
  await claimFirstInboundMessage(db, conversation, receivedAt)
  const { error: bumpError } = await db.rpc('bump_conversation_on_inbound', {
    p_conversation_id: id, p_last_message_text: preview(event),
  })
  if (bumpError) console.error('[channels] conversation update failed:', bumpError.message)
  await reopenClosedConversation(db, conversation)
  await noteClosingMessage(db, id, receivedAt)
  await db.from('tasks').update({ customer_replied_at: receivedAt }).eq('contact_id', contact.id).is('completed_at', null)
  if (blocked) return

  if (!contact.owner_id) await db.rpc('give_new_chat', { p_page_id: page.page_id, p_contact_id: contact.id })
  after(() => pushInboundMessage(db, { conversationId: id, contactName: contact.name ?? '', text: preview(event) }))

  if (event.about?.kind === 'comment') {
    // A comment is public, so the bot stays out of it. The rules may answer.
    if (!contact.blocked_at) {
      await planCommentAnswer(db, page.page_id, {
        id: event.about.id, channel, text: event.text, postId: event.about.post_id ?? null, isReply: Boolean(event.about.parent_id),
        contactId: contact.id, conversationId: id,
      })
    }
  } else if (!(await handleStop(desk, contact, id, event.text))) {
    await noteNumber(desk, contact, event.text)
    await firstReply(desk, contact, conversation)
    await dispatchInboundToAiReply({
      accountId, conversationId: id, contactId: contact.id, configOwnerUserId: userId, inboundMessageId: event.mid,
    })
  }
  await dispatchWebhookEvent(db, accountId, 'message.received', {
    conversation_id: id,
    contact_id: contact.id,
    whatsapp_message_id: event.mid,
    content_type: event.files[0]?.kind ?? 'text',
    text: event.text,
  })
}

/** An automatic text of the CRM itself. One that fails must not lose the message. */
async function say(desk: Desk, contact: Contact, conversationId: string, text: string, auto: 'first_reply' | 'stop') {
  const { db, page, channel } = desk
  try {
    await sendOnChannel(db, { accountId: page.account_id, conversationId, channel, contact }, { text, byPerson: false },
      async (part) => { await saveSent(db, conversationId, part, { sender_type: 'bot', auto }) })
  } catch (err) {
    console.error(`[channels] ${auto}:`, reasonOf(err))
  }
}

/** STOP ends marketing on every channel, START begins it again. True when it was one of the two. */
async function handleStop(desk: Desk, contact: Contact, conversationId: string, text: string | null): Promise<boolean> {
  const { db, page } = desk
  const intent = page.stop_on ? optOutIntent(text, page.stop_words) : null
  if (!intent) return false
  const changed = await setOptOut(db, page.account_id, contact.id, intent === 'stop' ? 'keyword' : null)
  // "Start" from someone who never left is an ordinary message.
  if (!changed) return intent === 'stop'
  await say(desk, contact, conversationId, intent === 'stop' ? page.stop_reply || OPTED_OUT_REPLY : OPTED_IN_REPLY, 'stop')
  return true
}

/** A phone number written in the chat: may be somebody who is on WhatsApp too. */
async function noteNumber({ db, page }: Desk, contact: Contact, text: string | null): Promise<void> {
  if (contact.phone) return
  const typed = text?.match(/\+?\d[\d\s().-]{6,18}\d/)?.[0]
  if (!typed) return
  const phone = leadPhone(typed, await ownCallingCode(db, page.account_id))
  if (!phone || phone === contact.said_phone) return
  await db.from('contacts').update({ said_phone: phone, said_phone_at: new Date().toISOString() }).eq('id', contact.id)
}

/** Once, to the first message of a person. The AI agent answers by itself. */
async function firstReply(desk: Desk, contact: Contact, conversation: Conversation): Promise<void> {
  const { db, page } = desk
  if (!page.reply_on || contact.blocked_at || (page.ai_on && !conversation.ai_autoreply_disabled)) return
  const { count } = await db.from('messages').select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id).or('about.is.null,about->>kind.neq.comment')
  if (count !== 1) return
  const { data: open } = await db.rpc('in_work_time', { p_account_id: page.account_id, p_minutes: 0 })
  // Outside working hours it gives the next morning.
  const text = Date.parse(open) - Date.now() < 60_000 ? page.reply_day : page.reply_night || page.reply_day
  if (text) await say(desk, contact, conversation.id, text, 'first_reply')
}

/** Written in the Facebook or Instagram app: shown here too, in chats the CRM knows. */
async function saveOurs(desk: Desk, event: ChannelEvent): Promise<void> {
  const { db, page } = desk
  await new Promise((done) => setTimeout(done, ECHO_WAIT_MS))
  let conversationId: string | undefined
  if (event.person) {
    const contact = await findContact(desk, event.person)
    if (!contact) return
    const { data } = await db.from('conversations').select('id').eq('contact_id', contact.id).limit(1)
    conversationId = data?.[0]?.id
  } else if (event.replyTo) {
    const { data } = await db.from('messages').select('conversation_id, conversations!inner(account_id)')
      .eq('message_id', event.replyTo).eq('conversations.account_id', page.account_id).limit(1)
    conversationId = data?.[0]?.conversation_id
  }
  if (!conversationId || !(await save(desk, conversationId, event, { sender_type: 'agent', status: 'sent' }))) return
  const at = event.at.toISOString()
  await db.from('conversations').update({ last_message_text: preview(event), last_message_at: at }).eq('id', conversationId)
  await pauseForTeamReply(db, page.account_id, conversationId)
}

/** They took the message back, so it goes here as well. */
async function forget({ db, page }: Desk, mid: string): Promise<void> {
  const { data } = await db.from('messages').select('id, conversations!inner(account_id)')
    .eq('message_id', mid).eq('conversations.account_id', page.account_id)
  for (const { id } of data ?? []) {
    const { error } = await db.from('messages')
      .update({ content_type: 'text', content_text: '[Message deleted]', media_url: null }).eq('id', id)
    if (error) console.error('[channels] delete failed:', error.message)
  }
}
