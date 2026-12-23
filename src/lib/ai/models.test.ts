import { describe, expect, it } from 'vitest'
import { chatModelIds } from './models'

describe('chatModelIds', () => {
  it('keeps chat models, without the prefix Gemini adds, sorted', () => {
    const data = [
      'models/gemini-3.5-flash-lite',
      'models/gemini-embedding-001',
      'models/gemini-3.5-flash-preview-tts',
      'models/imagen-4.0',
      'meta-llama/llama-4-instruct',
      'gpt-3.5-turbo-instruct',
      'claude-haiku-5-5',
    ].map((id) => ({ id }))
    expect(chatModelIds({ data })).toEqual([
      'claude-haiku-5-5',
      'gemini-3.5-flash-lite',
      'meta-llama/llama-4-instruct',
    ])
  })

  it('gives an empty list for anything unexpected', () => {
    expect(chatModelIds(null)).toEqual([])
    expect(chatModelIds({ data: [null, {}, { id: 3 }] })).toEqual([])
  })
})
