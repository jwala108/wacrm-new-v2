import { AI_PROVIDER_DEFAULT_MODEL } from './defaults'
import type { AiProvider } from './types'

// ============================================================
// Provider choices shown in Settings -> AI.
//
// Gemini and OpenRouter both expose an OpenAI-style chat completions
// endpoint, so they are stored as `openai_compatible` with a fixed base
// URL. That keeps the database, the SSRF-checked compat adapter and the
// usage log unchanged, while the form still offers them as their own
// options and recognises them again on load.
// ============================================================

export type AiProviderChoice = AiProvider | 'gemini' | 'openrouter'

interface HostedPreset {
  baseUrl: string
  model: string
  keyPlaceholder: string
}

export const AI_HOSTED_PRESETS: Record<'gemini' | 'openrouter', HostedPreset> = {
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
    keyPlaceholder: 'AIza...',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    // Router that always picks a $0 model, so the default key works
    // without paid credits.
    model: 'openrouter/free',
    keyPlaceholder: 'sk-or-...',
  },
}

export function isHostedPreset(choice: AiProviderChoice): choice is 'gemini' | 'openrouter' {
  return choice === 'gemini' || choice === 'openrouter'
}

function comparable(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '')
}

/** Which form option a stored (provider, base_url) pair belongs to. */
export function choiceFromConfig(
  provider: AiProvider,
  baseUrl: string | null | undefined,
): AiProviderChoice {
  if (provider !== 'openai_compatible' || !baseUrl) return provider
  const url = comparable(baseUrl)
  for (const [choice, preset] of Object.entries(AI_HOSTED_PRESETS)) {
    if (url === comparable(preset.baseUrl)) return choice as 'gemini' | 'openrouter'
  }
  return 'openai_compatible'
}

/** The (provider, base_url) pair to send for a form option. */
export function configFromChoice(
  choice: AiProviderChoice,
  customBaseUrl: string,
): { provider: AiProvider; base_url: string | null } {
  if (isHostedPreset(choice)) {
    return { provider: 'openai_compatible', base_url: AI_HOSTED_PRESETS[choice].baseUrl }
  }
  if (choice === 'openai_compatible') {
    return { provider: 'openai_compatible', base_url: customBaseUrl.trim() }
  }
  return { provider: choice, base_url: null }
}

export function defaultModelFor(choice: AiProviderChoice): string {
  if (isHostedPreset(choice)) return AI_HOSTED_PRESETS[choice].model
  return choice === 'openai_compatible' ? '' : AI_PROVIDER_DEFAULT_MODEL[choice]
}

/**
 * Default models from earlier releases that providers now reject (404).
 * Treated as defaults so the form swaps them for the current model.
 */
export const RETIRED_DEFAULT_MODELS: readonly string[] = [
  'gemini-2.5-flash',
  'openai/gpt-5.4-mini',
]

/** Every default model, so a provider switch can tell a typed model apart. */
export const ALL_DEFAULT_MODELS: readonly string[] = [
  ...Object.values(AI_PROVIDER_DEFAULT_MODEL),
  ...Object.values(AI_HOSTED_PRESETS).map((p) => p.model),
  ...RETIRED_DEFAULT_MODELS,
]
