import { fetchCompatible, normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'
import { providerHttpError, toNetworkError } from './providers/shared'
import type { ProviderConfig } from './types'

const TIMEOUT_MS = 10_000

/** Models that cannot hold a chat; providers list them all together. */
const NOT_CHAT =
  /embed|tts|audio|speech|whisper|transcri|realtime|live|image|imagen|dall-e|sora|veo|lyria|moderation|rerank|aqa|robotics|computer-use|babbage|davinci|turbo-instruct/i

/** Ids from a provider's model list that can answer a chat, sorted. */
export function chatModelIds(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const ids = data
    .map((m) => (m as { id?: unknown } | null)?.id)
    .filter((id): id is string => typeof id === 'string' && id !== '')
    // Gemini lists "models/<id>", a chat request takes the bare id.
    .map((id) => id.replace(/^models\//, ''))
    .filter((id) => !NOT_CHAT.test(id))
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

/** The models the account's key can use. Throws `AiError` on failure. */
export async function listChatModels(config: Omit<ProviderConfig, 'model'>): Promise<string[]> {
  const { provider, apiKey, baseUrl } = config
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const bearer = { Authorization: `Bearer ${apiKey}` }
  let res: Response
  if (provider === 'openai_compatible') {
    const url = normalizeOpenAiCompatibleBaseUrl(baseUrl ?? '').replace(
      /\/chat\/completions$/,
      '/models',
    )
    res = await fetchCompatible(url, { headers: bearer, signal })
  } else {
    try {
      res =
        provider === 'anthropic'
          ? await fetch('https://api.anthropic.com/v1/models?limit=1000', {
              headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
              signal,
            })
          : await fetch('https://api.openai.com/v1/models', { headers: bearer, signal })
    } catch (err) {
      throw toNetworkError(err)
    }
  }
  if (!res.ok) throw await providerHttpError('AI', res)
  return chatModelIds(await res.json().catch(() => null))
}
