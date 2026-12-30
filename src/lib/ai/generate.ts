import {
  AiError,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
  type ProviderConfig,
  type ProviderResult,
  type UnansweredQuestion,
} from './types'
import { HANDOFF_SENTINEL, SILENT_SENTINEL, MAX_OUTPUT_TOKENS, aiRequestTimeoutMs } from './defaults'
import { CLOSING_NOTE, closingKind, isClosingLength } from './closing'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'
import { mergeConsecutive } from './providers/shared'
import { getT } from '@/lib/i18n/translate'
import { readShopMarkers } from '@/lib/store/markers'

const t = getT('LibErrors')

export interface GenerateArgs {
  config: ProviderConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
  /** Overrides the default per-call provider timeout. */
  timeoutMs?: number
  /** Overrides the default output cap. */
  maxTokens?: number
  /** Let the model think first: for replies a customer reads. */
  think?: boolean
}

/** One raw call to the account's configured provider. */
export async function callProvider(args: GenerateArgs): Promise<ProviderResult> {
  try {
    return await callRaw(args)
  } catch (err) {
    // Who makes a sold model is not for the people who use it.
    if (!args.config.sold || !(err instanceof AiError)) throw err
    console.error(`[ai] model ${args.config.sold.id} failed:`, err.message)
    throw new AiError(t('ai.modelFailed', { model: args.config.sold.name }), { code: err.code, status: err.status })
  }
}

async function callRaw(args: GenerateArgs): Promise<ProviderResult> {
  const { config, systemPrompt, messages } = args
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs: args.timeoutMs ?? aiRequestTimeoutMs(),
    maxTokens: args.maxTokens ?? MAX_OUTPUT_TOKENS,
    baseUrl: config.baseUrl,
    think: args.think,
  }

  switch (config.provider) {
    case 'openai':
      return generateOpenAi(providerArgs)
    case 'openai_compatible':
      return generateOpenAiCompatible(providerArgs)
    case 'anthropic':
      return generateAnthropic(providerArgs)
    default:
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }
}

/**
 * Generate the next reply from the account's configured provider, then
 * parse the control markers out of the raw text. Throws `AiError` on any
 * provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const result = await callProvider({ think: true, ...args })
  return parseGeneration(result.text, result.usage)
}

const RETRY_WAIT_MS = 800
/** Less time than this is not worth starting another call for. */
const MIN_ATTEMPT_MS = 5_000

function isRetryable(err: unknown): boolean {
  return (
    err instanceof AiError &&
    ['timeout', 'network_error', 'rate_limited', 'provider_error', 'empty_response'].includes(err.code)
  )
}

/**
 * `generateReply` with one more try after a passing failure (timeout,
 * network, rate limit, provider error), all inside `budgetMs`. Used when a
 * customer is waiting and nobody is there to press "try again".
 */
export async function generateReplyWithRetry(
  args: GenerateArgs,
  budgetMs = 42_000,
): Promise<GenerateResult> {
  const deadline = Date.now() + budgetMs
  // The first try may not use up the time the second one needs.
  const first = Math.min(args.timeoutMs ?? aiRequestTimeoutMs(), Math.floor(budgetMs * 0.6))
  try {
    return await generateReply({ ...args, timeoutMs: first })
  } catch (err) {
    if (!isRetryable(err)) throw err
    const left = deadline - Date.now() - RETRY_WAIT_MS
    if (left < MIN_ATTEMPT_MS) throw err
    console.warn('[ai] reply failed, trying once more:', err)
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS))
    return generateReply({ ...args, timeoutMs: left })
  }
}

const REPEAT_MIN_WORDS = 8
const REPEAT_SHARE = 0.7

function words(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
}

const triples = (list: string[]): string[] =>
  list.slice(2).map((_, i) => `${list[i]} ${list[i + 1]} ${list[i + 2]}`)

/**
 * True when most of `text` already stood in one earlier reply of the
 * business, which may have been sent in two messages. Short replies ("Yes, sure!") may come back, so they never count.
 */
export function repeatsEarlierReply(text: string, messages: ChatMessage[]): boolean {
  const list = words(text)
  if (list.length < REPEAT_MIN_WORDS) return false
  const wanted = triples(list)
  return mergeConsecutive(messages).some((m) => {
    if (m.role !== 'assistant') return false
    const earlier = new Set(triples(words(m.content)))
    return wanted.filter((t) => earlier.has(t)).length / wanted.length >= REPEAT_SHARE
  })
}

const REPEAT_NOTE =
  'Your draft for this reply was almost the same as a message the business already sent in this chat, so it was not sent. ' +
  'Write a different reply that answers the newest customer message and moves the chat on. ' +
  'If the customer asked for that information again, give it again, but only the part they need and in new words.'

const HERE_IS_A_LINK =
  /(here(?:['’]s| is| are)|\by(?:e|eh|ah) (?:rah[aie]|lo|lijiye)|(?:यह|ये|यहाँ) (?:रह[ाीे]|है))[^.?!।\n]{0,60}(link|लिंक)/iu

/** True when `text` hands over a link that is not in it. */
export function missesItsLink(text: string): boolean {
  return HERE_IS_A_LINK.test(text) && !/https?:\/\/|www\./i.test(text)
}

const LINK_NOTE =
  'Your draft for this reply said that it contains a link, but no link was in it, so it was not sent. ' +
  'Write the reply again with the full web address from the knowledge base in it. If there is no such address, do not say that you are sending a link.'

function addUsage(a: AiUsage | null, b: AiUsage | null): AiUsage | null {
  if (!a || !b) return a ?? b
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  }
}

/**
 * `generateReplyWithRetry` for a customer chat: a reply that repeats an
 * earlier business message or forgets its link is written once more. If that is not possible
 * in time, the first reply is used, because an answer beats none.
 *
 * Emojis get no reply, and an "ok" or "not interested" one or two words. A
 * model that writes more there is not sent: silence is better than chatter.
 */
export async function generateFreshReply(
  args: GenerateArgs,
  budgetMs = 42_000,
): Promise<GenerateResult> {
  const closing = closingKind(args.messages)
  if (closing === 'silent') {
    return { text: '', handoff: false, silent: true, unanswered: [], usage: null }
  }
  if (closing === 'short') {
    const reply = await generateReplyWithRetry(
      { ...args, systemPrompt: `${args.systemPrompt}\n\n${CLOSING_NOTE}` },
      budgetMs,
    )
    return reply.handoff || isClosingLength(reply.text)
      ? reply
      : { ...reply, text: '', silent: true }
  }

  const deadline = Date.now() + budgetMs
  const first = await generateReplyWithRetry(args, budgetMs)
  const note = missesItsLink(first.text)
    ? LINK_NOTE
    : repeatsEarlierReply(first.text, args.messages)
      ? REPEAT_NOTE
      : null
  if (first.handoff || !note) return first
  const left = deadline - Date.now()
  if (left < MIN_ATTEMPT_MS) return first
  try {
    const second = await generateReply({
      ...args,
      systemPrompt: `${args.systemPrompt}\n\n${note}`,
      timeoutMs: Math.min(args.timeoutMs ?? aiRequestTimeoutMs(), left),
    })
    const best = second.handoff || second.silent || second.text ? second : first
    return { ...best, usage: addUsage(first.usage, second.usage) }
  } catch (err) {
    console.warn('[ai] could not rewrite a reply:', err)
    return first
  }
}

const UNANSWERED_PATTERN = /\[\[UNANSWERED:([^\]]*)(?:\]\]|\]|$)/gi
const MAX_QUESTION_LENGTH = 300

/**
 * Split the raw model output into reply text and control markers. The
 * handoff sentinel can appear alone or trailing a partial reply; either
 * way the turn is a handoff. Markers never reach the customer, including
 * one cut off by the output limit.
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const unanswered: UnansweredQuestion[] = []
  const { text: words, shop } = readShopMarkers(raw)
  const withoutQuestions = words.replace(UNANSWERED_PATTERN, (_match, body: string) => {
    const [question, section] = body.split('|').map((part) => part.trim())
    if (question) {
      unanswered.push({
        question: question.slice(0, MAX_QUESTION_LENGTH),
        section: section || null,
      })
    }
    return ''
  })
  const handoff = withoutQuestions.includes(HANDOFF_SENTINEL)
  const text = withoutQuestions
    .split(HANDOFF_SENTINEL)
    .join('')
    .split(SILENT_SENTINEL)
    .join('')
    .trim()
  const silent = !handoff && !text && !shop && withoutQuestions.includes(SILENT_SENTINEL)
  return { text, handoff, silent, unanswered, usage, ...(shop ? { shop } : {}) }
}
