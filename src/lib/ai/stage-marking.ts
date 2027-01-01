import type { SupabaseClient } from '@supabase/supabase-js'
import { dispatchLeadStageEvent, previewLeadStageEvent } from '@/lib/capi/dispatch'
import type { AiUsage, ChatMessage, ProviderConfig } from './types'
import { analyzeChat, asksForName, isRealQuote, normalizeQuote, secondCheck } from './stage-analysis'
import { canMove, loadStagesWithRules, type LeadStage, type StageWithRule } from './stage-rules'
import { logAiUsage } from './usage'

// ============================================================
// Mark a lead's stage after a customer message, only when it is clear.
// Otherwise nothing happens: a wrong mark can reach Meta and teach the
// ads the wrong thing. Called by the timer, see stage-reader.ts.
// ============================================================

/** A model that thinks first can need most of this; nobody waits for it. */
export const CALL_MS = 60_000
/** After this long the timer sends the ad event, if the app stopped before it did. */
const EVENT_LEASE_MS = 5 * 60_000
/** The app's clock and the database's clock may differ a little. */
const CLOCK_SLACK_MS = 60_000
/** A lead leaving an end stage must have said something new. */
const FRESH_CUSTOMER_MESSAGES = 3

export interface PastSuggestion {
  stage_id: string
  status: string
  quotes: string[]
  resolved_at: string | null
}

/** True when a person already said no to this and the customer has not
 *  said anything new since. */
export function wasAlreadyRefused(
  past: PastSuggestion[],
  stageId: string,
  quotes: string[]
): boolean {
  const refused = new Set(
    past
      .filter((p) => p.stage_id === stageId && (p.status === 'ignored' || p.status === 'undone'))
      .flatMap((p) => p.quotes.map(normalizeQuote))
  )
  return refused.size > 0 && quotes.every((q) => refused.has(normalizeQuote(q)))
}

/** True when the lead's present stage was chosen by a person rather than
 *  by the agent, so the agent has to ask before changing it. */
export function wasSetByPerson(
  lastMove: { changed_by: string | null; changed_at: string } | null,
  past: PastSuggestion[],
  currentStageId: string | null
): boolean {
  if (!lastMove?.changed_by) return false
  const movedAt = Date.parse(lastMove.changed_at)
  // Accepting a suggestion is logged under the person who accepted it, but
  // it is still the agent's mark.
  return !past.some(
    (p) =>
      p.stage_id === currentStageId &&
      (p.status === 'accepted' || p.status === 'applied') &&
      p.resolved_at !== null &&
      Math.abs(Date.parse(p.resolved_at) - movedAt) <= CLOCK_SLACK_MS
  )
}

export interface MarkArgs {
  /** Service-role client. */
  db: SupabaseClient
  config: ProviderConfig
  accountId: string
  conversationId: string
  contactId: string
  messages: ChatMessage[]
}

export type MarkOutcome = 'none' | 'pending' | 'applied'

/** Throws when it could not finish, so that the chat is read again later. */
export async function markLeadStage(args: MarkArgs): Promise<MarkOutcome> {
  const { db, config, accountId, conversationId, contactId, messages } = args

  const stages = await loadStagesWithRules(db, accountId)
  const { data: contact, error: contactError } = await db
    .from('contacts')
    .select('lead_stage_id, name_by_team')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (contactError) throw contactError
  if (!contact) return 'none'
  const currentId = (contact.lead_stage_id as string | null) ?? null
  const current = stages.find((s) => s.id === currentId) ?? null

  const candidates = stages.filter((s) => canMove(current, s))
  // A name that the team typed is never replaced.
  const withName = !contact.name_by_team
  if (candidates.length === 0 && !(withName && asksForName(messages))) return 'none'

  const log = (usage: AiUsage | null) =>
    logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'stage_check',
      config,
      usage,
    })

  const analysis = await analyzeChat({
    config,
    messages,
    stages: candidates,
    current,
    withName,
    timeoutMs: CALL_MS,
  })
  await log(analysis.usage)
  if (withName && analysis.customerName) {
    const { name, quote } = analysis.customerName
    const { error } = await db.rpc('save_customer_name', {
      p_contact: contactId,
      p_account: accountId,
      p_name: name,
      p_quote: quote,
    })
    // The stage still counts.
    if (error) console.error('[ai stages] could not save the name:', error.message)
  }
  const decision = analysis.decision
  const stage = candidates.find((s) => s.id === decision?.stageId)
  if (!decision || !stage) return 'none'

  if (current?.kind === 'closed') {
    const fresh = messages.filter((m) => m.role === 'user').slice(-FRESH_CUSTOMER_MESSAGES)
    if (!decision.quotes.some((q) => isRealQuote(q, fresh))) return 'none'
  }

  const { data: pastRows, error: pastError } = await db
    .from('ai_stage_suggestions')
    .select('id, stage_id, status, quotes, resolved_at')
    .eq('contact_id', contactId)
    .eq('account_id', accountId)
    .order('created_at', { ascending: false })
    .limit(30)
  if (pastError) throw pastError
  const past = (pastRows ?? []) as (PastSuggestion & { id: string })[]
  if (past.some((p) => p.status === 'pending' && p.stage_id === stage.id)) return 'none'
  if (wasAlreadyRefused(past, stage.id, decision.quotes)) return 'none'

  const second = await secondCheck({
    config,
    messages,
    stage,
    timeoutMs: CALL_MS,
  })
  await log(second.usage)
  if (!second.agrees) return 'none'

  const automatic = stage.mode === 'automatic' && (await mayActAlone(args, stage, past, current))
  return automatic
    ? apply(args, stage, currentId, decision.quotes)
    : suggest(args, stage, currentId, decision.quotes)
}

async function mayActAlone(
  { db, accountId, contactId }: MarkArgs,
  stage: StageWithRule,
  past: PastSuggestion[],
  current: LeadStage | null
): Promise<boolean> {
  const { data: lastMove, error } = await db
    .from('lead_stage_history')
    .select('changed_by, changed_at, from_stage_id')
    .eq('contact_id', contactId)
    .order('changed_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  // On from an open stage is what the rule is for. Out of an end stage that a
  // person chose, or back to where they just took the lead away, is not.
  const tookAway = lastMove?.changed_by && lastMove.from_stage_id === stage.id
  if (tookAway) return false
  if (current?.kind === 'closed' && wasSetByPerson(lastMove, past, current.id)) return false

  // "Confirm before sending to Meta" is the account's own rule and holds
  // for the agent too.
  const event = await previewLeadStageEvent({
    db,
    accountId,
    contactId,
    stageId: stage.id,
    previousStageId: current?.id ?? null,
  })
  return !event?.confirm
}

async function closePending({ db, accountId, contactId }: MarkArgs): Promise<void> {
  const { error } = await db
    .from('ai_stage_suggestions')
    .update({ status: 'replaced', resolved_at: new Date().toISOString() })
    .eq('contact_id', contactId)
    .eq('account_id', accountId)
    .eq('status', 'pending')
  if (error) throw error
}

async function suggest(
  args: MarkArgs,
  stage: StageWithRule,
  previousStageId: string | null,
  quotes: string[]
): Promise<MarkOutcome> {
  await closePending(args)
  const { error } = await args.db.from('ai_stage_suggestions').insert({
    account_id: args.accountId,
    contact_id: args.contactId,
    conversation_id: args.conversationId,
    stage_id: stage.id,
    previous_stage_id: previousStageId,
    quotes,
    status: 'pending',
  })
  // 23505: another message of the same chat got there first.
  if (error && error.code !== '23505') throw error
  return error ? 'none' : 'pending'
}

async function apply(
  args: MarkArgs,
  stage: StageWithRule,
  previousStageId: string | null,
  quotes: string[]
): Promise<MarkOutcome> {
  const { db, accountId, contactId } = args
  // Only while the lead is still where we read it: a person who moved it
  // in the meantime wins.
  const move = db
    .from('contacts')
    .update({ lead_stage_id: stage.id })
    .eq('id', contactId)
    .eq('account_id', accountId)
  const { data: moved, error } = await (
    previousStageId ? move.eq('lead_stage_id', previousStageId) : move.is('lead_stage_id', null)
  ).select('id')
  if (error) throw error
  if (!moved || moved.length === 0) return 'none'

  await closePending(args)
  const { data: logged, error: logError } = await db.from('ai_stage_suggestions').insert({
    account_id: accountId,
    contact_id: contactId,
    conversation_id: args.conversationId,
    stage_id: stage.id,
    previous_stage_id: previousStageId,
    quotes,
    status: 'applied',
    resolved_at: new Date().toISOString(),
    event_due_at: new Date(Date.now() + EVENT_LEASE_MS).toISOString(),
  }).select('id').single()
  if (logError) console.error('[ai stages] could not log the change:', logError)

  await dispatchLeadStageEvent({
    db,
    accountId,
    contactId,
    stageId: stage.id,
    previousStageId,
  })
  if (logged) await db.from('ai_stage_suggestions').update({ event_due_at: null }).eq('id', logged.id)
  return 'applied'
}
