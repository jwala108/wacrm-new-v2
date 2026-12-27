import { describe, expect, it } from 'vitest'
import { canMove, defaultStageMode, isMarkable, type StageWithRule } from './stage-rules'

function stage(id: string, position: number, over: Partial<StageWithRule> = {}): StageWithRule {
  return {
    id,
    name: id,
    color: '#000000',
    position,
    meta_event: null,
    meta_event_enabled: true,
    is_default: false,
    kind: 'open',
    mode: 'ask',
    rule: 'a rule',
    sent_text: '',
    ...over,
  }
}

const fresh = stage('new', 0, { is_default: true, rule: '' })
const interested = stage('interested', 1)
const qualified = stage('qualified', 2, { meta_event: 'LeadSubmitted' })
const sale = stage('sale', 3, { meta_event: 'Purchase', kind: 'closed' })
const lost = stage('lost', 4, { kind: 'closed' })
const junk = stage('junk', 5, { kind: 'closed' })

describe('who marks a stage by default', () => {
  it('leaves a sale to people, asks before Meta hears, and ends leads alone', () => {
    expect(defaultStageMode(sale)).toBe('manual')
    expect(defaultStageMode(qualified)).toBe('ask')
    expect(defaultStageMode(interested)).toBe('ask')
    expect(defaultStageMode(lost)).toBe('automatic')
  })

  it('never marks a stage without a rule, a manual one or the starting one', () => {
    expect(isMarkable(stage('x', 1, { rule: '  ' }))).toBe(false)
    expect(isMarkable(stage('x', 1, { mode: 'manual' }))).toBe(false)
    expect(isMarkable(stage('x', 1, { is_default: true }))).toBe(false)
  })
})

describe('canMove', () => {
  it('goes forward, not back', () => {
    expect(canMove(fresh, qualified)).toBe(true)
    expect(canMove(interested, qualified)).toBe(true)
    expect(canMove(qualified, interested)).toBe(false)
    expect(canMove(qualified, qualified)).toBe(false)
  })

  it('never leaves a sale', () => {
    expect(canMove(sale, lost)).toBe(false)
    expect(canMove(sale, qualified)).toBe(false)
  })

  it('reaches an end stage from any open stage, wherever it stands in the list', () => {
    expect(canMove(qualified, stage('lost', 1, { kind: 'closed' }))).toBe(true)
  })

  it('lets a customer who comes back leave Lost, but does not swap end stages', () => {
    expect(canMove(lost, qualified)).toBe(true)
    expect(canMove(lost, sale)).toBe(true)
    expect(canMove(lost, junk)).toBe(false)
  })
})
