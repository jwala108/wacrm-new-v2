import type { SupabaseClient } from '@supabase/supabase-js'

import { metaToken } from '@/lib/ads/access'
import { pageToken, reasonOf } from '@/lib/meta-pages/pages'
import { metaCall } from '@/lib/whatsapp/phone-tools'
import type { MessageAbout } from '@/types'
import type { PageChannel } from './events'
import { saveSent, sendOnChannel } from './send'

/** Words in a comment, and what goes out by itself (migration 111). */
export interface CommentRule {
  id: string
  page_id: string
  is_on: boolean
  words: string[]
  exact: boolean
  instagram: boolean
  facebook: boolean
  posts: { id: string; text: string; image: string | null }[]
  replies: string[]
  like_it: boolean
  private_text: string | null
  button_text: string | null
  button_url: string | null
  wait_minutes: number
  again: 'post' | 'once' | 'always'
  first_only: boolean
  tag_id: string | null
}

export type RuleValues = Omit<CommentRule, 'id' | 'page_id'>

/** Meta cuts a longer title off. */
export const BUTTON_LIMIT = 20
/** The text above a button. */
export const PRIVATE_LIMIT = 640
export const REPLY_LIMIT = 1000

/** What is wrong with a rule, or null. */
export function ruleProblem(rule: RuleValues): 'words' | 'where' | 'answer' | 'button' | 'link' | null {
  if (!rule.words.length) return 'words'
  if (!rule.instagram && !rule.facebook) return 'where'
  if (!rule.replies.length && !rule.private_text) return 'answer'
  if (rule.button_text || rule.button_url) {
    if (!rule.button_text || !rule.private_text) return 'button'
    if (!rule.button_url || !isHttps(rule.button_url)) return 'link'
  }
  return null
}

export function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:' && /^https:\/\/[^/]+\.[^/]+/.test(url)
  } catch {
    return false
  }
}

/** Letters, digits and marks of any script, so "Price?" and "price" are one word. */
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()

export interface CommentFacts {
  channel: PageChannel
  text: string | null
  postId: string | null
  /** Written under another comment. */
  isReply: boolean
}

export function fits(rule: RuleValues, comment: CommentFacts): boolean {
  if (!rule.is_on || !(comment.channel === 'instagram' ? rule.instagram : rule.facebook)) return false
  if (rule.first_only && comment.isReply) return false
  if (rule.posts.length && !rule.posts.some((post) => post.id === comment.postId)) return false
  const text = plain(comment.text ?? '')
  return rule.words.some((word) => {
    const wanted = plain(word)
    if (!wanted) return false
    // Whole words only: "rate" is not in "celebrate".
    return rule.exact ? text === wanted : ` ${text} `.includes(` ${wanted} `)
  })
}

/** Finds the first rule that fits and notes its answer. */
export async function planCommentAnswer(
  db: SupabaseClient,
  pageId: string,
  comment: CommentFacts & { id: string; contactId: string; conversationId: string },
): Promise<void> {
  const { data, error } = await db.from('comment_rules').select('*').eq('page_id', pageId).eq('is_on', true).order('created_at')
  if (error) throw new Error(error.message)
  const rule = (data as CommentRule[]).find((r) => fits(r, comment))
  if (!rule) return
  const { data: id, error: failed } = await db.rpc('plan_comment_answer', {
    p_rule_id: rule.id, p_comment_id: comment.id, p_post_id: comment.postId, p_contact_id: comment.contactId, p_conversation_id: comment.conversationId,
  })
  if (failed) throw new Error(failed.message)
  if (id && !rule.wait_minutes) await sendCommentAnswers(db)
}

interface Answer { id: string; account_id: string; rule_id: string; comment_id: string; contact_id: string; conversation_id: string }

/** Sends the answers whose time has come. */
export async function sendCommentAnswers(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('take_comment_answers')
  if (error) return console.error('[comments] taking answers failed:', error.message)
  for (const answer of data as Answer[]) {
    const problems = await answerComment(db, answer).catch((err) => ({ sent: false, errors: [reasonOf(err)] }))
    const { error: failed } = await db.from('comment_answers')
      .update({ state: problems.sent ? 'sent' : 'failed', error: problems.errors.join('\n').slice(0, 500) || null }).eq('id', answer.id)
    if (failed) console.error('[comments] saving an answer failed:', failed.message)
  }
}

async function answerComment(db: SupabaseClient, answer: Answer): Promise<{ sent: boolean; errors: string[] }> {
  const [{ data: rule }, { data: contact }, { data: message }] = await Promise.all([
    db.from('comment_rules').select('*').eq('id', answer.rule_id).single<CommentRule>(),
    db.from('contacts').select('instagram_id, messenger_id, meta_page_id, blocked_at').eq('id', answer.contact_id).single(),
    db.from('messages').select('id, about').eq('conversation_id', answer.conversation_id).eq('message_id', answer.comment_id).single(),
  ])
  const about = message?.about as Extract<MessageAbout, { kind: 'comment' }> | undefined
  if (!rule || !contact || !about) throw new Error('The comment is not here any more')
  if (contact.blocked_at) throw new Error('This person is blocked')
  if (about.deleted) throw new Error('The comment was deleted')
  const channel = about.channel!
  const target = { accountId: answer.account_id, conversationId: answer.conversation_id, channel, contact }
  const errors: string[] = []
  let sent = false
  const step = async (what: () => Promise<unknown>) => {
    try {
      await what()
      sent = true
    } catch (err) {
      errors.push(reasonOf(err))
    }
  }
  const send = (text: string, privately: boolean) => sendOnChannel(
    db, target,
    {
      text, byPerson: false,
      comment: {
        about, privately,
        ...(privately && rule.button_text && rule.button_url ? { button: { title: rule.button_text, url: rule.button_url } } : {}),
      },
    },
    async (part) => {
      await saveSent(db, answer.conversation_id, part, {
        sender_type: 'bot', auto: privately ? 'private' : 'comment', reply_to_message_id: message!.id,
      })
    },
  )
  if (rule.like_it && channel === 'messenger') {
    const own = await metaToken(db, answer.account_id)
    // A like that fails is no reason to write "failed" on the answer.
    await metaCall(await pageToken(own ?? '', rule.page_id), `${answer.comment_id}/likes`, 'POST', {}).catch((err) => errors.push(reasonOf(err)))
  }
  if (rule.replies.length) await step(() => send(rule.replies[Math.floor(Math.random() * rule.replies.length)], false))
  if (rule.private_text) await step(() => send(rule.private_text!, true))
  return { sent, errors }
}
