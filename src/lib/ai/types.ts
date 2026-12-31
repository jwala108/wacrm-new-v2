// ============================================================
// Shared types for the AI reply assistant (bring-your-own-key).
//
// One small provider-agnostic surface so the inbox draft route and the
// inbound auto-reply bot both talk to `generateReply` without caring
// whether the account is on OpenAI or Anthropic.
// ============================================================

import type { ShopMarkers } from '@/lib/store/markers'

export type AiProvider = 'openai' | 'anthropic' | 'openai_compatible'

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  provider: AiProvider
  model: string
  /** Base URL for OpenAI-compatible providers; null for native providers. */
  baseUrl: string | null
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional OpenAI-compatible key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null
  /** Sent to the customer at handover; null = the ready-made message. */
  handoffMessage: string | null
  /** Whether "Draft with AI" is offered in the inbox. */
  draftEnabled: boolean
  /** A paused chat goes back to the agent once the team has been quiet
   *  this long. 0 = only when someone resumes it. */
  resumeAfterHours: number
  /** The reply count of a chat starts again after this long without an
   *  agent reply. 0 = never. */
  replyCountResetHours: number
  /** Set when the model is not on a key of the account itself. */
  sold?: SoldModel
}

/**
 * A model somebody else pays the AI company for: the platform, or an agency.
 * The account only ever sees `name`; rates are rupees for a million tokens.
 */
export interface SoldModel {
  id: string
  name: string
  agencyId: string | null
  /** On the platform's key, so the account pays by the price. */
  billed: boolean
  price: { read: number; wrote: number }
  cost: { read: number; wrote: number }
}

/** The part of the setup a provider call needs. */
export type ProviderConfig = Pick<AiConfig, 'provider' | 'model' | 'baseUrl' | 'apiKey' | 'sold'>

/** A single conversation turn in the shape both providers accept. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Token counts for one provider call, normalized across OpenAI
 * (`prompt`/`completion`) and Anthropic (`input`/`output`). Null when
 * the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** In dollars, from the providers that say it (OpenRouter). */
  costUsd?: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Something a customer asked that the agent had no answer for. */
export interface UnansweredQuestion {
  question: string
  /** Section name the model picked, when it named one. */
  section: string | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** True when the model chose to send nothing (auto-reply mode). */
  silent: boolean
  /** Questions the model could not answer, stripped from the text. */
  unanswered: UnansweredQuestion[]
  /** An item to send or an order to make, see lib/store/ai.ts. */
  shop?: ShopMarkers
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
