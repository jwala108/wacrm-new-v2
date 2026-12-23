import { describe, expect, it } from 'vitest'

import { isPushEndpoint } from './endpoint'

describe('isPushEndpoint', () => {
  it('takes the push services of the browsers', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://web.push.apple.com/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-pn1p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isPushEndpoint(url), url).toBe(true)
    }
  })
  it('refuses everything else', () => {
    for (const url of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.test/x',
      'https://evilpush.apple.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://a@fcm.googleapis.com/x',
      'https://127.0.0.1/x',
      '',
      null,
    ]) {
      expect(isPushEndpoint(url), String(url)).toBe(false)
    }
  })
})
