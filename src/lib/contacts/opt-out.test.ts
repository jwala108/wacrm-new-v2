import { describe, expect, it } from 'vitest'

import { optOutIntent } from './opt-out'

describe('optOutIntent', () => {
  it('takes the word alone, in any case and with an end mark', () => {
    for (const text of ['STOP', ' stop. ', 'Stop!', 'Unsubscribe', 'Stop promotions', 'message  band karo', 'बंद करो।']) {
      expect(optOutIntent(text), text).toBe('stop')
    }
    for (const text of ['START', 'subscribe']) expect(optOutIntent(text), text).toBe('start')
  })
  it('leaves ordinary sentences alone', () => {
    for (const text of ['please stop the order', "don't stop", 'when do we start?', 'nonstop', '', null]) {
      expect(optOutIntent(text), String(text)).toBeNull()
    }
  })
})
