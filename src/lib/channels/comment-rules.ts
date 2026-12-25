import type { PageChannel } from './events'

/** Words in a comment, and what goes out by itself (migration 131). */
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
