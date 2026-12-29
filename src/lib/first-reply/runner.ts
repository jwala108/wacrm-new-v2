import type { SupabaseClient } from '@supabase/supabase-js'

import { inTurns, MISSING_VALUE, outcomeOf, sendDripMessage, type Sent } from '@/lib/drip/runner'
import type { DripMessage } from '@/lib/drip/message'
import { engineSendInteractiveButtons, engineSendText } from '@/lib/flows/meta-send'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { withName, type FirstReplyKind } from './types'
import { writeFirstReply } from './write'

// Sends the first replies that are due. Who gets one, and when, is decided in
// migration 196: take_due_first_replies() hands each out once.

const BATCH = 10
/** The route may run 300 s, and one AI message can take 45. */
const TIME_BUDGET_MS = 200_000
/** WhatsApp's limit for a message with buttons. */
const MAX_WITH_BUTTONS = 1024

export interface DueFirstReply {
  send_id: string
  account_id: string
  contact_id: string
  conversation_id: string
  user_id: string
  last_inbound_at: string
  kind: FirstReplyKind
  body: string
  buttons: string[]
  hint: string
  template: DripMessage | null
}

type FirstReplySent = Omit<Sent, 'outcome'> & { outcome: Sent['outcome'] | 'wrote_again' }

export async function sendFirstReply(db: SupabaseClient, due: DueFirstReply): Promise<FirstReplySent> {
  let wamid: string | null = null
  try {
    let text = ''
    if (due.kind === 'ai') {
      const written = await writeFirstReply(db, due)
      if (written === null) return { outcome: 'failed', wamid, error: 'The AI found nothing to add' }
      text = written
    } else if (due.kind === 'text') {
      const { data, error } = await db
        .from('contacts')
        .select('name')
        .eq('id', due.contact_id)
        .eq('account_id', due.account_id)
        .single()
      if (error) throw new Error(error.message)
      text = withName(due.body, data.name)
      if (!text) return { outcome: 'failed', wamid, error: MISSING_VALUE }
    }

    // Writing takes the AI a while; a message of theirs gets its own answer.
    const { data: chat, error } = await db
      .from('conversations')
      .select('last_inbound_at')
      .eq('id', due.conversation_id)
      .single()
    if (error) throw new Error(error.message)
    if (Date.parse(chat.last_inbound_at) !== Date.parse(due.last_inbound_at)) {
      return { outcome: 'wrote_again', wamid, error: null }
    }

    if (due.kind === 'template') {
      if (!due.template) return { outcome: 'blocked', wamid, error: 'No template is chosen' }
      return await sendDripMessage(db, { ...due, message: due.template })
    }
    const target = {
      accountId: due.account_id,
      userId: due.user_id,
      conversationId: due.conversation_id,
      contactId: due.contact_id,
      onAccepted: (id: string) => {
        wamid = id
      },
    }
    if (due.kind === 'text' && due.buttons.length > 0) {
      await engineSendInteractiveButtons({
        ...target,
        bodyText: text.slice(0, MAX_WITH_BUTTONS),
        buttons: due.buttons.map((title, i) => ({ id: `first_reply_${i + 1}`, title })),
      })
    } else {
      await engineSendText({ ...target, text, aiGenerated: due.kind === 'ai' })
    }
    return { outcome: 'sent', wamid, error: null }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    if (wamid) {
      // The customer has it, only our own copy is missing.
      console.error('[first reply] sent, but not saved to the chat:', text)
      return { outcome: 'sent', wamid, error: null }
    }
    return { outcome: outcomeOf(err), wamid, error: (err instanceof MetaApiError && err.details) || text }
  }
}

export async function runDueFirstReplies(db: SupabaseClient): Promise<void> {
  const deadline = Date.now() + TIME_BUDGET_MS
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('take_due_first_replies', { p_limit: BATCH })
    if (error) {
      console.error('[first reply] take_due_first_replies failed:', error.message)
      return
    }
    const due = (data ?? []) as DueFirstReply[]
    if (due.length === 0) return
    await inTurns(due, async (one) => {
      const sent = await sendFirstReply(db, one)
      const args = { p_send_id: one.send_id, p_outcome: sent.outcome, p_wamid: sent.wamid, p_error: sent.error }
      let { error: failed } = await db.rpc('settle_first_reply', args)
      if (failed) ({ error: failed } = await db.rpc('settle_first_reply', args))
      // Its row stays, so it is never sent twice.
      if (failed) console.error('[first reply] settle_first_reply failed:', failed.message)
    })
  }
}
