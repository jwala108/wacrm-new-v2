import { describe, expect, it } from 'vitest'
import { maxDuration } from '@/app/api/lead-score/cron/route'
import { maxDuration as testDuration } from '@/app/api/ai/lead-score/test/route'
import * as score from './score-reader'
import { CALL_MS } from './stage-marking'
import * as stage from './stage-reader'

describe('the timer that reads chats', () => {
  it('ends before the server stops it, even when every call takes the longest', () => {
    const stages = (stage.PER_RUN / stage.AT_ONCE) * 2 * CALL_MS
    const scores = (score.PER_RUN / score.AT_ONCE) * score.CALL_MS
    expect(Math.max(stages, scores)).toBeLessThan(maxDuration * 1000)
    expect(score.CALL_MS).toBeLessThan(testDuration * 1000)
  })
})
