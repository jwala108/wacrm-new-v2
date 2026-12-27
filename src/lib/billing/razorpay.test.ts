import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { readNews, signedByRazorpay } from './razorpay'

const news = (event: string, entity: unknown) => ({ event, payload: { subscription: { entity } } })

describe('readNews', () => {
  const sub = { id: 'sub_1', status: 'active', current_end: 1572892200 }
  it('moves the paid time only for a payment', () => {
    expect(readNews(news('subscription.charged', sub))).toEqual({ id: 'sub_1', status: 'active', until: '2019-11-04T18:30:00.000Z' })
    expect(readNews(news('subscription.activated', sub))?.until).toBeNull()
    expect(readNews(news('subscription.halted', { ...sub, status: 'halted' }))).toEqual({ id: 'sub_1', status: 'halted', until: null })
  })
  it('leaves everything else alone', () => {
    for (const x of [null, {}, news('payment.captured', sub), news('subscription.charged', undefined)]) expect(readNews(x)).toBeNull()
  })
})

it('accepts only a body signed with our secret', () => {
  const signature = createHmac('sha256', 's').update('{"a":1}').digest('hex')
  expect(signedByRazorpay('{"a":1}', signature, 's')).toBe(true)
  expect(signedByRazorpay('{"a":2}', signature, 's')).toBe(false)
  expect(signedByRazorpay('{"a":1}', 'x', 's')).toBe(false)
  expect(signedByRazorpay('{"a":1}', null, 's')).toBe(false)
})
