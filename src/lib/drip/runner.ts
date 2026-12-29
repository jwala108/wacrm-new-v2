import type { SupabaseClient } from '@supabase/supabase-js'

import { engineSendTemplate } from '@/lib/automations/meta-send'
import type { Answer } from '@/lib/meta-pages/lead'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { fillBlanks, templateProblem, type DripMessage } from './message'

// ============================================================
// Sends the drip and follow-up messages that are due. The database picks
// them (take_due_*), so two runs at once never take the same one, and is
// told how each went (settle_*). What to do after a failure is decided
// there too, see migration 089.
// ============================================================

const BATCH = 20
const AT_ONCE = 5
/** The route may run 300 s; what is left goes with the next minute's run. */
const TIME_BUDGET_MS = 200_000

/** 'refused': WhatsApp said no, for this person or for everyone. */
export type SendOutcome = 'sent' | 'failed' | 'blocked' | 'refused' | 'uncertain'

/** Refusals that are about this one person. */
const PERSON_CODES = new Set([
  130472, // in Meta's marketing experiment
  130497, // country not allowed
  131021, // sender is the recipient
  131026, // cannot receive it
  131030, // not on the test number's list
  131049, // has had enough marketing messages
  131050, // stopped marketing messages from this business
  131056, // too many messages to this person
  132005, // too long once filled in
])

/** What an error means for this message. */
export function outcomeOf(err: unknown): SendOutcome {
  if (err instanceof MetaApiError) {
    if (err.code === null) return err.httpStatus >= 500 ? 'uncertain' : 'blocked'
    if (PERSON_CODES.has(err.code)) return 'failed'
    // 132xxx: the template is paused, changed or gone.
    if (err.code === 190 || Math.floor(err.code / 1000) === 132) return 'blocked'
    return 'refused'
  }
  // fetch: the connection broke or timed out, maybe after it was accepted.
  if (err instanceof TypeError || (err instanceof Error && /Abort|Timeout/.test(err.name))) {
    return 'uncertain'
  }
  // Nothing was sent: no WhatsApp connection, or the template needs more.
  return 'blocked'
}

interface DueMessage {
  account_id: string
  contact_id: string
  conversation_id: string
  user_id: string
  message: DripMessage
  /** Of a lead form, for the first message to its lead. */
  answers?: Answer[]
}

export interface Sent {
  outcome: SendOutcome
  wamid: string | null
  error: string | null
  /** Meta's number of the error. */
  code?: number | null
}

/** Stored instead of a message; the page has the words for it. */
export const MISSING_VALUE = 'missing_value'

export async function sendDripMessage(db: SupabaseClient, due: DueMessage, followUpDate?: string): Promise<Sent> {
  let wamid: string | null = null
  try {
    const { message } = due
    const [{ data: contact, error }, { row: template }] = await Promise.all([
      db
        .from('contacts')
        .select('name, phone, email, company, wa_user_id')
        .eq('id', due.contact_id)
        .eq('account_id', due.account_id)
        .single(),
      resolveTemplateRow(db, due.account_id, message.template, message.language),
    ])
    if (error) throw new Error(error.message)
    if (!template || templateProblem(template)) {
      return { outcome: 'blocked', wamid, error: `The template "${message.template}" cannot be sent` }
    }
    if (!contact.phone && !contact.wa_user_id) {
      return { outcome: 'failed', wamid, error: MISSING_VALUE }
    }

    let customValues: Map<string, string> | undefined
    if (Object.values(message.variables ?? {}).some((v) => v.type === 'custom_field')) {
      const { data, error: valuesError } = await db
        .from('contact_custom_values')
        .select('custom_field_id, value')
        .eq('contact_id', due.contact_id)
      if (valuesError) throw new Error(valuesError.message)
      customValues = new Map(data.map((v) => [v.custom_field_id, v.value ?? '']))
    }
    const { params, missing } = fillBlanks(template.body_text, message, {
      contact,
      customValues,
      followUpDate,
      answers: due.answers,
    })
    if (missing.length > 0) return { outcome: 'failed', wamid, error: MISSING_VALUE }

    await engineSendTemplate({
      accountId: due.account_id,
      userId: due.user_id,
      conversationId: due.conversation_id,
      contactId: due.contact_id,
      templateName: message.template,
      language: message.language,
      params,
      onAccepted: (id) => {
        wamid = id
      },
    })
    return { outcome: 'sent', wamid, error: null }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    if (wamid) {
      // The customer has it, only our own copy is missing.
      console.error('[drip] sent, but not saved to the chat:', text)
      return { outcome: 'sent', wamid, error: null }
    }
    const meta = err instanceof MetaApiError ? err : null
    return { outcome: outcomeOf(err), wamid, error: meta?.details ?? text, code: meta?.code }
  }
}

export async function inTurns<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) await work(item)
    }),
  )
}

/** The day as the customer reads it, in the language of the template. */
export function writtenDate(at: string, language: string, timeZone: string): string {
  const options = { day: 'numeric', month: 'long', timeZone } as const
  try {
    return new Date(at).toLocaleDateString(language.replace('_', '-'), options)
  } catch {
    return new Date(at).toLocaleDateString('en', options)
  }
}

async function settle(db: SupabaseClient, fn: string, id: Record<string, string>, sent: Sent) {
  const args = { ...id, p_outcome: sent.outcome, p_wamid: sent.wamid, p_error: sent.error }
  let { error } = await db.rpc(fn, args)
  if (error) ({ error } = await db.rpc(fn, args))
  // Left as it is, the check marks it "not known" after 15 minutes and
  // asks a person to look. It is never sent twice.
  if (error) console.error(`[drip] ${fn} failed:`, error.message)
}

export async function runDueDrips(db: SupabaseClient): Promise<void> {
  const deadline = Date.now() + TIME_BUDGET_MS

  const takeAll = async <T>(fn: string, work: (due: T) => Promise<void>) => {
    while (Date.now() < deadline) {
      const { data, error } = await db.rpc(fn, { p_limit: BATCH })
      if (error) {
        console.error(`[drip] ${fn} failed:`, error.message)
        return
      }
      const due = (data ?? []) as T[]
      await inTurns(due, work)
      // Not `due.length < BATCH`: people who no longer qualify are dropped
      // on the way, so a short batch does not mean it was the last one.
      if (due.length === 0) return
    }
  }

  // The day a customer asked for comes first.
  await takeAll<DueMessage & { follow_up_id: string; send_at: string; timezone: string }>(
    'take_due_follow_ups',
    async (due) => {
      const date = writtenDate(due.send_at, due.message.language, due.timezone)
      await settle(db, 'settle_follow_up', { p_id: due.follow_up_id }, await sendDripMessage(db, due, date))
    },
  )
  await takeAll<DueMessage & { send_id: string }>('take_due_drips', async (due) => {
    await settle(db, 'settle_drip_send', { p_send_id: due.send_id }, await sendDripMessage(db, due))
  })
}
