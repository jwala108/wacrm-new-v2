import { describe, expect, it, vi } from 'vitest'
import { buildSystemPrompt, replyShape } from './defaults'

describe('reply shape', () => {
  it('covers four different shapes', () => {
    expect(new Set([0, 0.4, 0.7, 0.9].map(replyShape)).size).toBe(4)
  })

  it('is drawn for automatic replies only', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(buildSystemPrompt({ userPrompt: null, mode: 'auto_reply', chatStarted: true })).toContain(replyShape(0))
    expect(buildSystemPrompt({ userPrompt: null, mode: 'draft' })).not.toContain('drawn this shape')
  })

  it('is always two messages for the first reply of a chat', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(buildSystemPrompt({ userPrompt: null, mode: 'auto_reply' })).toContain(replyShape(0.9))
  })
})
