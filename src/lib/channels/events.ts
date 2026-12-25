import type { Channel, MessageAbout } from '@/types'

/**
 * Reads what Meta sends for Instagram, Messenger and comments. The two
 * spell the same things differently; from here on they look alike.
 */

export type PageChannel = Exclude<Channel, 'whatsapp'>
export type FileKind = 'image' | 'video' | 'audio' | 'document'

export interface ChannelEvent {
  /** Meta's id of the person. Null for a comment of ours. */
  person: string | null
  name?: string
  username?: string
  mid: string
  at: Date
  /** Sent from the Page or the Instagram account itself, here or in Meta's own apps. */
  ours: boolean
  text: string | null
  files: { kind: FileKind; url: string }[]
  about: MessageAbout | null
  /** The post a comment stands under. */
  postId?: string
  replyTo: string | null
  referral: unknown
}

export interface EntryEvents {
  messages: ChannelEvent[]
  comments: ChannelEvent[]
  deleted: string[]
  /** Lead forms somebody filled in. */
  leads: { id: string; formId?: string }[]
  /** Up to when a person has read, or was given, our messages. */
  seen: { person: string; status: 'delivered' | 'read'; until: Date }[]
}

/** One `entry` of a delivery. Everything may be missing. */
export interface MetaEntry {
  id?: string
  time?: number
  messaging?: MessagingItem[]
  changes?: { field?: string; value?: CommentValue }[]
}

interface Attachment { type?: string; payload?: { url?: string; title?: string } }

interface MessagingItem {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    is_deleted?: boolean
    attachments?: Attachment[]
    reply_to?: { mid?: string; story?: { url?: string } }
    referral?: unknown
  }
  postback?: { mid?: string; title?: string; referral?: unknown }
  // Messenger says up to when; Instagram names the newest message.
  read?: { watermark?: number; mid?: string }
  delivery?: { watermark?: number }
  referral?: unknown
}

interface CommentValue {
  // Lead form
  leadgen_id?: string | number
  form_id?: string | number
  // Facebook
  item?: string
  verb?: string
  comment_id?: string
  post_id?: string
  message?: string
  created_time?: number
  post?: { permalink_url?: string }
  photo?: string
  // Instagram
  id?: string
  text?: string
  media?: { id?: string }
  // Both
  parent_id?: string
  from?: { id?: string; name?: string; username?: string }
}

const FILES: Record<string, FileKind> = {
  image: 'image', video: 'video', ig_reel: 'video', reel: 'video', audio: 'audio', file: 'document',
}

/** Meta sends seconds in some places and milliseconds in others. */
function dateOf(time = Date.now()): Date {
  return new Date(time > 1e11 ? time : time * 1000)
}

function readMessage(item: MessagingItem): ChannelEvent | null {
  const { message, postback } = item
  const mid = message?.mid ?? postback?.mid
  const ours = message?.is_echo === true
  const person = (ours ? item.recipient : item.sender)?.id
  if (!mid || !person) return null

  const attachments = message?.attachments ?? []
  const files = attachments.flatMap((a) => {
    const kind = FILES[a.type ?? '']
    return kind && a.payload?.url ? [{ kind, url: a.payload.url }] : []
  })
  const mention = attachments.find((a) => a.type === 'story_mention')
  // Shared posts and links: their address is all there is to show.
  const shared = attachments
    .filter((a) => !FILES[a.type ?? ''] && a !== mention)
    .map((a) => [a.payload?.title, a.payload?.url].filter(Boolean).join('\n'))
  const text = [message?.text ?? postback?.title, mention && 'Mentioned you in their story', ...shared]
    .filter(Boolean).join('\n')
  const story = message?.reply_to?.story ?? mention?.payload

  return {
    person,
    mid,
    at: dateOf(item.timestamp),
    ours,
    text: text || (files.length ? null : '[Unsupported message]'),
    files,
    about: story ? { kind: 'story', url: story.url ?? null } : null,
    replyTo: message?.reply_to?.mid ?? null,
    referral: message?.referral ?? postback?.referral ?? item.referral ?? null,
  }
}

function readComment(channel: PageChannel, ownId: string, entry: MetaEntry, value: CommentValue): ChannelEvent | null {
  const id = value.comment_id ?? value.id
  if (!id || !value.from?.id) return null
  const ours = value.from.id === ownId
  // Facebook names the post as the parent of a first comment.
  const parent = value.parent_id && value.parent_id !== value.post_id ? value.parent_id : null
  return {
    person: ours ? null : value.from.id,
    name: value.from.name,
    username: value.from.username,
    mid: id,
    at: dateOf(value.created_time ?? entry.time),
    ours,
    text: value.message || value.text || (value.photo ? null : '[Sticker or GIF]'),
    files: value.photo ? [{ kind: 'image', url: value.photo }] : [],
    about: {
      kind: 'comment',
      id,
      parent_id: parent,
      post_url: value.post?.permalink_url ?? null,
      post_id: value.media?.id ?? value.post_id ?? null,
      channel,
    },
    postId: value.media?.id ?? value.post_id,
    replyTo: parent,
    referral: null,
  }
}

export function readEntry(channel: PageChannel, ownId: string, entry: MetaEntry): EntryEvents {
  const events: EntryEvents = { messages: [], comments: [], deleted: [], leads: [], seen: [] }
  for (const item of entry.messaging ?? []) {
    if (item.message?.is_deleted) {
      if (item.message.mid) events.deleted.push(item.message.mid)
      continue
    }
    const mark = item.read ?? item.delivery
    if (mark && item.sender?.id) {
      events.seen.push({ person: item.sender.id, status: item.read ? 'read' : 'delivered', until: dateOf(mark.watermark ?? item.timestamp) })
      continue
    }
    const message = readMessage(item)
    if (message) events.messages.push(message)
  }
  for (const { field, value } of entry.changes ?? []) {
    if (field === 'leadgen' && value?.leadgen_id) {
      events.leads.push({ id: String(value.leadgen_id), formId: value.form_id ? String(value.form_id) : undefined })
    }
    const isComment = channel === 'instagram'
      ? field === 'comments'
      : field === 'feed' && value?.item === 'comment' && value.verb === 'add'
    const comment = isComment && value ? readComment(channel, ownId, entry, value) : null
    if (comment) events.comments.push(comment)
  }
  return events
}
