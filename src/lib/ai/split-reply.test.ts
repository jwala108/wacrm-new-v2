import { expect, it } from 'vitest'
import { splitReply, typingMs } from './split-reply'

it('starts the second message at the first empty line', () => {
  expect(splitReply('Hi\n\nWhat is your name?')).toEqual(['Hi', 'What is your name?'])
  expect(splitReply('One\n \nTwo\n\n\nThree')).toEqual(['One', 'Two\nThree'])
  expect(splitReply('Code: ABNJ\nNext line')).toEqual(['Code: ABNJ\nNext line'])
  expect(splitReply(' \n\n ')).toEqual([])
})

it('never types longer than 5 seconds', () => {
  expect(typingMs('Ok')).toBeLessThan(2_000)
  expect(typingMs('x'.repeat(500))).toBe(5_000)
})
