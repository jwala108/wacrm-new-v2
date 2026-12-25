import { describe, expect, it } from 'vitest'

import { buildWebEvent } from '@/lib/capi/events'
import { clickTime, landingLead } from './lead'
import { landingHtml, type LandingPage } from './page'

const page = {
  id: 'p1', name: 'Diwali offer', calling_code: '91',
  content: {
    headline: 'Open <b>today</b>', text: '', points: ['"Free" & fast'], nameLabel: 'Name', phoneLabel: 'WhatsApp',
    button: 'Submit', consent: 'You agree to WhatsApp messages from Acme.', thanks: 'Thanks',
  },
} as unknown as LandingPage
const body = { id: '3f2b8c1a-1111-4222-8333-444455556666', name: ' Ravi ', phone: '98765 43210', url: 'https://crm.test/p/diwali' }
const visitor = { ip: '1.2.3.4', agent: 'Safari' }
const now = new Date('2026-12-25T10:00:00Z')

describe('landingLead', () => {
  it('takes a visitor without an ad as website', () => {
    expect(landingLead(page, body, visitor, now)).toMatchObject({
      source: 'website', click: null, name: 'Ravi', phone: '919876543210', answers: [],
      web: { consent: page.content.consent, url: body.url },
    })
  })

  it('takes a click on a Meta ad from the link, over an older cookie', () => {
    const lead = landingLead(page, { ...body, url: `${body.url}?fbclid=NewClick_1&ad_id=120001` },
      { ...visitor, fbc: 'fb.1.1700000000000.OldClick' }, now)
    expect(lead).toMatchObject({ source: 'meta', ad_id: '120001', click: `fb.1.${now.getTime()}.NewClick_1` })
  })

  it('keeps the time of the cookie for the same click, and knows a later visit', () => {
    const fbc = 'fb.1.1700000000000.NewClick_1'
    expect(landingLead(page, { ...body, url: `${body.url}?fbclid=NewClick_1` }, { ...visitor, fbc }, now)?.click).toBe(fbc)
    expect(landingLead(page, body, { ...visitor, fbc }, now)).toMatchObject({ source: 'meta', click: fbc })
    expect(clickTime(fbc)).toBe(new Date(1700000000000).toISOString())
  })

  it('takes a click on a Google ad, and the last ad clicked when there are two', () => {
    const fbc = 'fb.1.1700000000000.OldClick'
    expect(landingLead(page, { ...body, url: `${body.url}?gclid=Goog_123` }, { ...visitor, fbc }, now))
      .toMatchObject({ source: 'google', click: null, web: { google: 'gclid:Goog_123' } })
    expect(landingLead(page, body, { ...visitor, google: 'wbraid:Abc.123' }, now)).toMatchObject({ source: 'google' })
    expect(landingLead(page, { ...body, url: `${body.url}?fbclid=NewClick_1` }, { ...visitor, google: 'gclid:Goog_123' }, now))
      .toMatchObject({ source: 'meta', web: { google: null } })
  })

  it('keeps a number it cannot read as it was typed', () => {
    expect(landingLead(page, { ...body, phone: '12 34' }, visitor, now)).toMatchObject({
      phone: null, answers: [{ name: 'phone_number', value: '12 34' }],
    })
  })

  it('refuses what is no lead', () => {
    expect(landingLead(page, { ...body, id: 'x' }, visitor)).toBeNull()
    expect(landingLead(page, { ...body, name: {} }, visitor)).toBeNull()
    expect(landingLead(page, { ...body, phone: '' }, visitor)).toBeNull()
  })
})

it('writes the words of the page as text, never as code', () => {
  const html = landingHtml(page.content, { pixelId: "1');alert(1)//" })
  expect(html).not.toContain('<b>today</b>')
  expect(html).toContain('&#34;Free&#34; &#38; fast')
  expect(html).toContain("fbq('init','11')")
  expect(landingHtml(page.content)).not.toContain('<script')
})

describe('buildWebEvent', () => {
  const input = {
    eventId: 'e1', eventTime: now, fbc: 'fb.1.1700000000000.Abc', phoneHash: 'hash',
    visitor: { url: body.url, fbc: null, fbp: 'fb.1.1.2', ip: '1.2.3.4', agent: 'Safari' },
  }
  it('sends the form itself as a website event', () => {
    expect(buildWebEvent({ ...input, eventName: 'Lead', onPage: true })).toEqual({
      event_name: 'Lead', event_id: 'e1', event_time: now.getTime() / 1000, action_source: 'website', event_source_url: body.url,
      user_data: { fbc: input.fbc, ph: ['hash'], fbp: 'fb.1.1.2', client_ip_address: '1.2.3.4', client_user_agent: 'Safari' },
    })
  })
  it('sends a later stage as coming from the CRM, with the amount of a sale', () => {
    expect(buildWebEvent({ ...input, eventName: 'Purchase', onPage: false, value: 500, currency: 'inr' })).toMatchObject({
      action_source: 'system_generated',
      custom_data: { event_source: 'crm', lead_event_source: 'WACRM', value: 500, currency: 'INR' },
    })
  })
})
