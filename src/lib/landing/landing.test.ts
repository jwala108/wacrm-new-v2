import { describe, expect, it } from 'vitest'

import { buildWebEvent } from '@/lib/capi/events'
import { betterVersion, cameFrom, clickTime, landingLead } from './lead'
import { isInTime, landingHtml, pickVariant, versionOf, type LandingPage } from './page'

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
  it('sends a later stage without the marks of Meta forms, with the amount of a sale', () => {
    const sale = buildWebEvent({ ...input, eventName: 'Purchase', onPage: false, value: 500, currency: 'inr' })
    expect(sale).toMatchObject({ action_source: 'other' })
    expect(sale.custom_data).toEqual({ value: 500, currency: 'INR' })
  })
  it('leaves out the click of a visitor who clicked no ad', () => {
    expect(buildWebEvent({ ...input, fbc: null, eventName: 'Lead', onPage: true }).user_data).toEqual({
      ph: ['hash'], fbp: 'fb.1.1.2', client_ip_address: '1.2.3.4', client_user_agent: 'Safari',
    })
  })
})

describe('questions of the page', () => {
  const asks = {
    ...page,
    content: { ...page.content, questions: [
      { id: 'q1', label: 'City', type: 'text', options: [], required: true, field: 'f1' },
      { id: 'q2', label: 'Budget', type: 'choice', options: ['Low', 'High'], required: false, field: null },
      { id: 'q3', label: 'Mail', type: 'text', options: [], required: false, field: 'email' },
    ] },
  } as unknown as LandingPage

  it('keeps answers with their field, and only choices that were offered', () => {
    expect(landingLead(asks, { ...body, answers: { q1: ' Delhi ', q2: 'Free', q3: 'a@b.in', q9: 'x' } }, visitor)).toMatchObject({
      answers: [{ name: 'City', value: 'Delhi', field: 'f1' }, { name: 'Mail', value: 'a@b.in', field: 'email' }], email: 'a@b.in',
    })
  })
  it('takes the lead although a needed answer is missing, or is no mail address', () => {
    expect(landingLead(asks, { ...body, answers: 'x' }, visitor)?.answers).toEqual([])
    expect(landingLead(asks, { ...body, answers: { q3: 'nope' } }, visitor)?.email).toBeNull()
  })
})

it('knows a Google ad without a click by our own link', () => {
  expect(cameFrom('https://crm.test/p/x?utm_source=google&utm_medium=cpc', {}).source).toBe('google')
  expect(cameFrom('https://crm.test/p/x?utm_source=google&utm_medium=organic', {}).source).toBe('website')
})

it('puts only web addresses in links', () => {
  const html = landingHtml({ ...page.content, privacy: 'javascript:alert(1)', after: { to: 'link', url: 'javascript:alert(2)' } })
  expect(html).not.toContain('javascript:')
  expect(landingHtml({ ...page.content, after: { to: 'whatsapp', number: '+91 98-1', text: 'Hi & "you"', button: 'Chat' } }))
    .toContain('href="https://wa.me/91981?text=Hi%20%26%20%22you%22"')
})

it('is open between start and end', () => {
  const at = Date.parse('2026-12-25T10:00:00Z')
  expect(isInTime({ starts_at: null, ends_at: null }, at)).toBe(true)
  expect(isInTime({ starts_at: '2026-12-25T10:00:01Z', ends_at: null }, at)).toBe(false)
  expect(isInTime({ starts_at: null, ends_at: '2026-12-25T10:00:00Z' }, at)).toBe(false)
})

describe('two versions', () => {
  const test = { ...page, test_id: 't1', content: { ...page.content, b: { headline: 'Other', text: '', points: [], button: 'Go' } } }
  it('shows one of them, and the same one again', () => {
    expect(pickVariant(test, undefined, 0.4)).toBe('t1:a')
    expect(pickVariant(test, undefined, 0.6)).toBe('t1:b')
    expect(pickVariant(test, 't1:a', 0.6)).toBe('t1:a')
    expect(pickVariant(test, 't0:a', 0.6)).toBe('t1:b')
    expect(pickVariant(page, 't1:a')).toBe('')
    expect(versionOf(test.content, 't1:b')).toMatchObject({ headline: 'Other', nameLabel: 'Name' })
    expect(landingLead(test, { ...body, variant: 't1:b' }, visitor)?.web.variant).toBe('t1:b')
    expect(landingLead(test, { ...body, variant: 't9:b' }, visitor)?.web.variant).toBeNull()
  })
  it('names the better one only when chance is unlikely', () => {
    expect(betterVersion({ visitors: 20, leads: 0 }, { visitors: 20, leads: 20 })).toBeNull()
    expect(betterVersion({ visitors: 500, leads: 25 }, { visitors: 500, leads: 28 })).toBeNull()
    expect(betterVersion({ visitors: 500, leads: 25 }, { visitors: 500, leads: 50 })).toBe('b')
    expect(betterVersion({ visitors: 500, leads: 50 }, { visitors: 500, leads: 25 })).toBe('a')
  })
})
