import {
  AiError,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
  type ProviderConfig,
  type ProviderResult,
  type UnansweredQuestion,
} from './types'
import { HANDOFF_SENTINEL, MAX_OUTPUT_TOKENS, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'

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
}

/** One raw call to the account's configured provider. */
export async function callProvider(args: GenerateArgs): Promise<ProviderResult> {
  const { config, systemPrompt, messages } = args
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs: args.timeoutMs ?? aiRequestTimeoutMs(),
    maxTokens: args.maxTokens ?? MAX_OUTPUT_TOKENS,
    baseUrl: config.baseUrl,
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
  const result = await callProvider(args)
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
  const withoutQuestions = raw.replace(UNANSWERED_PATTERN, (_match, body: string) => {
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
  const text = withoutQuestions.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, unanswered, usage }
}
