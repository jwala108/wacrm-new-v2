import { describe, expect, it } from 'vitest'
import { AI_HOSTED_PRESETS, choiceFromConfig, configFromChoice, defaultModelFor } from './presets'
import { normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'

describe('AI provider presets', () => {
  it('stores Gemini and OpenRouter as openai_compatible with a fixed base URL', () => {
    expect(configFromChoice('gemini', 'ignored')).toEqual({
      provider: 'openai_compatible',
      base_url: AI_HOSTED_PRESETS.gemini.baseUrl,
    })
    expect(configFromChoice('openrouter', '')).toEqual({
      provider: 'openai_compatible',
      base_url: AI_HOSTED_PRESETS.openrouter.baseUrl,
    })
  })

  it('keeps native providers and custom URLs as they were', () => {
    expect(configFromChoice('anthropic', 'x')).toEqual({ provider: 'anthropic', base_url: null })
    expect(configFromChoice('openai_compatible', ' https://llm.example.com/v1 ')).toEqual({
      provider: 'openai_compatible',
      base_url: 'https://llm.example.com/v1',
    })
  })

  it('recognises a saved preset again, with or without /chat/completions', () => {
    expect(choiceFromConfig('openai_compatible', AI_HOSTED_PRESETS.gemini.baseUrl)).toBe('gemini')
    expect(choiceFromConfig('openai_compatible', 'https://openrouter.ai/api/v1/chat/completions/')).toBe(
      'openrouter',
    )
    expect(choiceFromConfig('openai_compatible', 'https://llm.example.com/v1')).toBe('openai_compatible')
    expect(choiceFromConfig('openai', null)).toBe('openai')
  })

  it('preset URLs pass the compat adapter validation', () => {
    expect(normalizeOpenAiCompatibleBaseUrl(AI_HOSTED_PRESETS.gemini.baseUrl)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    )
    expect(normalizeOpenAiCompatibleBaseUrl(AI_HOSTED_PRESETS.openrouter.baseUrl)).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    )
  })

  it('has a default model for every hosted preset', () => {
    expect(defaultModelFor('gemini')).toBe(AI_HOSTED_PRESETS.gemini.model)
    expect(defaultModelFor('openai_compatible')).toBe('')
  })
})
