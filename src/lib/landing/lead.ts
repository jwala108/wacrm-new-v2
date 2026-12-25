import { leadPhone } from '@/lib/meta-pages/lead'
import { safeReferralUrl } from '@/lib/contacts/referral-source'
import { phoneVariants } from '@/lib/whatsapp/phone-utils'
import type { LandingPage } from './page'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Meta's own form of a click: fb.<n>.<time in ms>.<fbclid> */
const FBC = /^fb\.\d\.(\d{13})\.[\w.-]{5,1000}$/
const META = /^(fb|ig|an|msg|facebook|instagram|meta)$/i

const words = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

export interface Visitor {
  fbc?: string
  fbp?: string
  ip: string
  agent: string | null
}

/** What was sent from the page, as add_form_lead() takes it. Null when it is no lead. */
export function landingLead(page: LandingPage, body: Record<string, unknown>, visitor: Visitor, now = new Date()) {
  const id = String(body.id ?? '').toLowerCase()
  const name = words(body.name, 100)
  const typed = words(body.phone, 30)
  if (!UUID.test(id) || !name || !typed) return null

  const url = safeReferralUrl(body.url)
  const query = new URL(url ?? 'https://x').searchParams
  const fbclid = query.get('fbclid')
  // The link is newer than the cookie; the cookie remembers when it was clicked.
  const fbc = [visitor.fbc, fbclid && `fb.1.${now.getTime()}.${fbclid}`]
    .find((click) => click && FBC.test(click) && (!fbclid || click.endsWith(`.${fbclid}`))) || null
  const phone = leadPhone(typed, page.calling_code)
  const adId = query.get('ad_id')
  return {
    id,
    at: now.toISOString(),
    page_id: 'landing',
    form_id: page.id,
    form_name: page.name,
    landing_page_id: page.id,
    source: fbc || META.test(query.get('utm_source') ?? '') ? 'meta' as const : 'website' as const,
    ad_id: adId && /^\d{5,25}$/.test(adId) ? adId : null,
    click: fbc,
    name,
    phone,
    phones: phone ? phoneVariants(phone) : [],
    // A number that cannot be read is still shown, as it was typed.
    answers: phone ? [] : [{ name: 'phone_number', value: typed }],
    web: {
      url,
      consent: page.content.consent,
      fbc,
      fbp: visitor.fbp && /^fb\.[\w.-]{5,100}$/.test(visitor.fbp) ? visitor.fbp : null,
      ip: visitor.ip,
      agent: visitor.agent?.slice(0, 500) ?? null,
    },
  }
}
export type LandingLead = NonNullable<ReturnType<typeof landingLead>>

/** When the ad was clicked, out of Meta's own form of the click. */
export function clickTime(fbc: string): string {
  return new Date(Number(FBC.exec(fbc)?.[1] ?? Date.now())).toISOString()
}
