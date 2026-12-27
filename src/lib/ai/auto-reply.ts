import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { alreadyAskedToWrite, buildConversationContext, newestCustomerLast } from './context'
import { broadcastTextFor } from './broadcast-text'
import { buildKnowledgeBlock, recordUnanswered } from './sections'
import { loadCustomerContext } from './customer'
import { generateFreshReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { effectiveHandoffMessage, effectiveInstructions } from './instructions'
import { buildHandoffSummary } from './handoff'
import { markLeadStage } from './stage-marking'
import { logAiUsage } from './usage'
import { notifyTeam } from './notify-team'
import { currentReplyCount, isPast, lastAiMessageAt, takeBackIfQuiet } from './pause'
import { recentCustomerText } from './query'
import { splitReply, typingMs } from './split-reply'
import type { AiConfig, ChatMessage, GenerateResult } from './types'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
  /** Meta's wamid of the message the customer replied to or tapped a
   *  button on, when there is one. */
  repliedToMessageId?: string
  /** What was just planned for this customer, see `planNamedDay`. */
  followUpNote?: string | null
  /** Epoch ms when work on this message began; the webhook has 60 s. */
  startedAt?: number
}

/** The webhook has 60 s in all; nothing new starts after this much. */
const TIME_BUDGET_MS = 50_000
/** People send one thought in several short messages: wait for the rest and
 *  answer them together. */
const WAIT_FOR_MORE_MS = 5_000
/** Asked to write instead of sending voice notes or photos: once an hour. */
const ASK_TO_WRITE_HOURS = 1

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - the agent is paused here (handover, take over or a team reply), and
 *     the team wrote less than the account's waiting time ago
 *   - there's nothing to reply to
 *
 * Reaching the per-conversation reply cap is not silent: the chat is
 * handed to the team and the customer is told. Nor is a failing provider:
 * the customer is told the team will reply, and the team is notified.
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  const deadline = (args.startedAt ?? Date.now()) + TIME_BUDGET_MS

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count, ai_paused_at')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    let replyCount: number = conv.ai_reply_count ?? 0
    if (conv.ai_autoreply_disabled) {
      const takenBack = await takeBackIfQuiet(
        db,
        conversationId,
        conv.ai_paused_at ?? null,
        config.resumeAfterHours,
      )
      if (!takenBack) return
      replyCount = 0
    } else if (conv.assigned_agent_id) {
      return // a human owns this thread
    } else {
      replyCount = await currentReplyCount(
        db,
        conversationId,
        replyCount,
        config.replyCountResetHours,
      )
    }

    await new Promise((resolve) => setTimeout(resolve, WAIT_FOR_MORE_MS))
    if (inboundMessageId && (await hasNewerInbound(db, conversationId, inboundMessageId))) return

    const messages = newestCustomerLast(await buildConversationContext(db, conversationId))
    if (messages.length === 0) return
    if (alreadyAskedToWrite(messages)) {
      const askedAt = await lastAiMessageAt(db, conversationId)
      if (askedAt && !isPast(askedAt, ASK_TO_WRITE_HOURS)) return
    }

    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if (replyCount >= config.autoReplyMaxPerConversation) {
      await handOver(db, args, config, messages, replyCount)
      return
    }

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = await checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      return
    }

    // Every gate has passed — we're committed to attempting a reply, so
    // show the customer "typing…" (and mark their message read) while the
    // retrieval + LLM round trips run. Meta clears the indicator after
    // 25 s or when our reply lands, whichever is first, so there's
    // nothing to undo on the handoff / no-text path. Strictly
    // best-effort: a failed indicator must never cost us the reply.
    // Only WhatsApp has it: its message ids start with "wamid.".
    if (inboundMessageId?.startsWith('wamid.')) {
      await showTypingIndicator(db, accountId, inboundMessageId)
    }

    const [knowledge, customer, broadcast] = await Promise.all([
      buildKnowledgeBlock(db, accountId, config, recentCustomerText(messages)),
      loadCustomerContext(db, accountId, contactId),
      args.repliedToMessageId
        ? broadcastTextFor(db, accountId, args.repliedToMessageId)
        : null,
    ])
    // Broadcasts are not stored in the chat, so put the one the customer
    // answered in front of their message.
    if (broadcast) {
      messages.splice(messages.length - 1, 0, { role: 'assistant', content: broadcast })
    }

    const systemPrompt = buildSystemPrompt({
      userPrompt: effectiveInstructions(config.systemPrompt),
      mode: 'auto_reply',
      knowledge: knowledge.text,
      customer,
      chatStarted: messages.some((m) => m.role === 'assistant'),
      followUpNote: args.followUpNote ?? undefined,
    })

    let result: GenerateResult
    try {
      result = await generateFreshReply(
        { config, systemPrompt, messages },
        Math.min(42_000, deadline - Date.now()),
      )
    } catch (err) {
      console.error('[ai auto-reply] no reply from the provider:', err)
      await tellAboutFailure(db, args, config, messages)
      return
    }
    const { text, handoff, silent, unanswered, usage } = result

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    })

    const markStage = () =>
      markLeadStage({ db, config, accountId, conversationId, contactId, messages, deadline })

    if (silent) {
      await markStage()
      return
    }

    if (handoff || !text) {
      await handOver(db, args, config, messages, replyCount)
      await markStage()
      return
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(db, conversationId, inboundMessageId))
    ) {
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) return

    for (const [i, part] of splitReply(text).entries()) {
      if (i > 0) {
        if (inboundMessageId?.startsWith('wamid.')) {
          await showTypingIndicator(db, accountId, inboundMessageId)
        }
        const pause = Math.min(typingMs(part), Math.max(0, deadline - Date.now()))
        await new Promise((resolve) => setTimeout(resolve, pause))
        // They wrote in between: that message has its own run, which
        // knows what was sent so far.
        if (inboundMessageId && (await hasNewerInbound(db, conversationId, inboundMessageId))) break
      }
      await engineSendText({
        accountId,
        userId: configOwnerUserId,
        conversationId,
        contactId,
        text: part,
        aiGenerated: true,
      })
    }

    // After the send, so the customer never waits for either of these.
    await recordUnanswered(db, accountId, knowledge.sections, unanswered)
    await markStage()
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

/**
 * Give the chat to the team: pause the agent here (until someone
 * resumes it or the waiting time is over), leave an internal note, tell the
 * customer, and give the chat to a person, who is alerted. With nobody to
 * give it to, it stays in the shared queue and the owners and admins are told.
 *
 * The pause is conditional, so two messages arriving together tell the
 * customer once, and a person who already took over is not talked over.
 */
async function handOver(
  db: ReturnType<typeof supabaseAdmin>,
  args: DispatchArgs,
  config: AiConfig,
  messages: ChatMessage[],
  replyCount: number,
): Promise<void> {
  const { data: paused, error } = await db
    .from('conversations')
    .update({
      ai_autoreply_disabled: true,
      ai_handoff_summary: buildHandoffSummary({ messages, replyCount }),
    })
    .eq('id', args.conversationId)
    .eq('ai_autoreply_disabled', false)
    .is('assigned_agent_id', null)
    .select('id')
  if (error) throw error
  if (!paused || paused.length === 0) return

  try {
    await engineSendText({
      accountId: args.accountId,
      userId: args.configOwnerUserId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: effectiveHandoffMessage(config.handoffMessage),
      aiGenerated: true,
    })
  } catch (err) {
    // The team must get the chat even when the message fails.
    console.error('[ai auto-reply] handover message failed:', err)
  }

  // Lead sharing, when it is on; else the lead's owner, else the person
  // chosen in the agent's setup. Whoever gets the chat is told.
  const { data: given, error: giveError } = await db.rpc('hand_over_lead', {
    p_contact_id: args.contactId,
    p_conversation_id: args.conversationId,
    p_fallback: config.handoffAgentId,
  })
  if (giveError) console.error('[ai auto-reply] could not hand the chat over:', giveError)
  const { user, waits } = (given ?? {}) as { user?: string | null; waits?: boolean }
  // `waits`: after hours, the lead is shared in the morning.
  if (!user && !waits) {
    await notifyTeam(db, {
      type: 'ai_handover',
      accountId: args.accountId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      userId: null,
    })
  }
}

/**
 * The provider gave no answer, also not on the second try. Tell the
 * customer that the team will reply, once, and tell the team. The agent is
 * not paused: it tries again on the next message.
 */
async function tellAboutFailure(
  db: ReturnType<typeof supabaseAdmin>,
  args: DispatchArgs,
  config: AiConfig,
  messages: ChatMessage[],
): Promise<void> {
  const { accountId, conversationId, contactId, inboundMessageId } = args
  // A newer message has its own run, which may well succeed.
  if (inboundMessageId && (await hasNewerInbound(db, conversationId, inboundMessageId))) return

  await notifyTeam(db, {
    type: 'ai_failed',
    accountId,
    conversationId,
    contactId,
    userId: config.handoffAgentId,
  })

  const text = effectiveHandoffMessage(config.handoffMessage)
  const lastSent = messages.findLast((m) => m.role === 'assistant')
  if (lastSent?.content === text) return
  // Same claim as a reply, so a person who took over is not talked over.
  const { data: claimed, error } = await db.rpc('claim_ai_reply_slot', {
    conversation_id: conversationId,
    max_replies: config.autoReplyMaxPerConversation,
  })
  if (error) throw error
  if (claimed !== true) return
  await engineSendText({
    accountId,
    userId: args.configOwnerUserId,
    conversationId,
    contactId,
    text,
    aiGenerated: true,
  })
}

async function hasNewerInbound(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}
