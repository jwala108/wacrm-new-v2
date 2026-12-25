import { describe, expect, it } from 'vitest'

import { fits, ruleProblem, type RuleValues } from './comment-rules'

const rule: RuleValues = {
  is_on: true, words: ['price', 'kitna milta'], exact: false, instagram: true, facebook: false, posts: [], replies: ['Check your inbox'],
  like_it: false, private_text: null, button_text: null, button_url: null, wait_minutes: 0, again: 'post', first_only: true, tag_id: null,
}
const comment = { channel: 'instagram' as const, text: 'Price?', postId: 'p1', isReply: false }

describe('fits', () => {
  it('finds whole words in any spelling, and no parts of words', () => {
    expect(fits(rule, comment)).toBe(true)
    expect(fits(rule, { ...comment, text: 'Refer ka KITNA  milta, hai' })).toBe(true)
    expect(fits(rule, { ...comment, text: 'priceless' })).toBe(false)
    expect(fits({ ...rule, words: ['कितना'] }, { ...comment, text: 'कितना मिलेगा?' })).toBe(true)
    expect(fits(rule, { ...comment, text: null })).toBe(false)
  })
  it('can ask for the word alone', () => {
    expect(fits({ ...rule, exact: true }, comment)).toBe(true)
    expect(fits({ ...rule, exact: true }, { ...comment, text: 'price please' })).toBe(false)
  })
  it('keeps to its network, its posts and first comments', () => {
    expect(fits(rule, { ...comment, channel: 'messenger' })).toBe(false)
    expect(fits(rule, { ...comment, isReply: true })).toBe(false)
    expect(fits({ ...rule, first_only: false }, { ...comment, isReply: true })).toBe(true)
    const chosen = { ...rule, posts: [{ id: 'p2', text: '', image: null }] }
    expect(fits(chosen, comment)).toBe(false)
    expect(fits(chosen, { ...comment, postId: 'p2' })).toBe(true)
    expect(fits({ ...rule, is_on: false }, comment)).toBe(false)
  })
})

it('says what is missing in a rule', () => {
  expect(ruleProblem(rule)).toBeNull()
  expect(ruleProblem({ ...rule, words: [] })).toBe('words')
  expect(ruleProblem({ ...rule, instagram: false })).toBe('where')
  expect(ruleProblem({ ...rule, replies: [] })).toBe('answer')
  expect(ruleProblem({ ...rule, button_text: 'Open' })).toBe('button')
  expect(ruleProblem({ ...rule, private_text: 'Hi', button_text: 'Open', button_url: 'http://x.com' })).toBe('link')
  expect(ruleProblem({ ...rule, private_text: 'Hi', button_text: 'Open', button_url: 'https://x.com/a' })).toBeNull()
})
