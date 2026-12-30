// ============================================================
// Click-to-WhatsApp Conversions API — pure helpers (no I/O).
//
// Spec: https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging
// ============================================================

/**
 * Business Messaging events a lead stage may be mapped to. Spelling is
 * exact — Meta silently ignores unknown names (`LeadQualified` is not
 * `QualifiedLead`). Keep in sync with `lead_stages_meta_event_known`
 * (migration 071).
 */
export const META_EVENTS = [
  'LeadSubmitted',
  'QualifiedLead',
  'Purchase',
  'InitiateCheckout',
  'AddToCart',
  'ViewContent',
  'OrderCreated',
  'OrderShipped',
  'OrderDelivered',
  'OrderCanceled',
  'OrderReturned',
  'CartAbandoned',
  'RatingProvided',
  'ReviewProvided',
] as const;

export type MetaEvent = (typeof META_EVENTS)[number];

export function isMetaEvent(value: unknown): value is MetaEvent {
  return (
    typeof value === 'string' && (META_EVENTS as readonly string[]).includes(value)
  );
}

/** An event name of one's own: for form and website leads only. As ad_events_name_ok (106). */
export const isEventName = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,49}$/.test(value);

/** Events that carry `custom_data.value` / `currency`. */
export function eventCarriesValue(event: string): boolean {
  return event === 'Purchase';
}

/** Meta rejects events whose `event_time` is older than 7 days. */
export const MAX_EVENT_AGE_SECONDS = 7 * 24 * 60 * 60;

export function isWithinMetaWindow(
  eventTime: Date,
  now: Date = new Date()
): boolean {
  const age = (now.getTime() - eventTime.getTime()) / 1000;
  return age <= MAX_EVENT_AGE_SECONDS;
}

/**
 * Meta credits a CTWA lead/purchase to an ad only when the chat is marked
 * within 7 days of the ad CLICK. Later events are accepted but attributed
 * to no ad. Null when the click time is unknown.
 */
export const CLICK_ATTRIBUTION_DAYS = 7;

export function clickWindowDaysLeft(
  clickAt: string | Date | null | undefined,
  at: Date = new Date()
): number | null {
  if (!clickAt) return null;
  const click = new Date(clickAt).getTime();
  if (Number.isNaN(click)) return null;
  const left = CLICK_ATTRIBUTION_DAYS - (at.getTime() - click) / 86_400_000;
  return left;
}

export function isWithinClickWindow(
  clickAt: string | Date | null | undefined,
  at: Date = new Date()
): boolean {
  const left = clickWindowDaysLeft(clickAt, at);
  return left === null || left >= 0;
}

/** What a landing page saved about the visitor (form_leads.web). */
export interface WebVisitor {
  url: string | null;
  fbc: string | null;
  fbp: string | null;
  ip: string;
  agent: string | null;
}

/**
 * What kind of ad click contacts.ctwa_clid holds. As click_kind() (106):
 * click-to-WhatsApp, Meta lead form, website ad of Meta, Google.
 */
export type ClickKind = 'ctwa' | 'form' | 'web' | 'google';
export function clickKind(click: string | null | undefined): ClickKind | null {
  if (!click) return null;
  if (click.startsWith('fb.')) return 'web';
  if (click.startsWith('lead:')) return 'form';
  return /^(gclid|gbraid|wbraid|glead):/.test(click) ? 'google' : 'ctwa';
}

/** In the log only: a landing page filled in without a click on an ad. Meta finds the person by number and browser. */
export const withoutAd = (formId: string) => `fb.site.${formId}`;
export const isWithoutAd = (click: string) => click.startsWith('fb.site.');

/** 'gclid:abc' as Google names it. A lead of Google's own form has a lead ID. */
export function splitGoogleClick(click: string): { type: 'gclid' | 'gbraid' | 'wbraid' | 'leadId'; id: string } {
  const at = click.indexOf(':');
  const type = click.slice(0, at);
  return { type: type === 'glead' ? 'leadId' : (type as 'gclid' | 'gbraid' | 'wbraid'), id: click.slice(at + 1) };
}

/** Google takes a conversion up to 90 days after the click. */
export const GOOGLE_CLICK_DAYS = 90;
/** Google does not know a click right away. */
export const GOOGLE_CLICK_WAIT_MS = 6 * 60 * 60 * 1000;

/** The lead's number and address, SHA-256 of what Meta asks for. */
export interface HashedPerson {
  /** Digits with country code. */
  phoneHash: string | null;
  emailHash?: string | null;
}
const personData = (person: HashedPerson) => ({
  ...(person.phoneHash && { ph: [person.phoneHash] }),
  ...(person.emailHash && { em: [person.emailHash] }),
});

/**
 * A stage of a lead that came through a form inside Facebook or Instagram.
 * Spec: https://developers.facebook.com/docs/marketing-api/conversions-api/conversion-leads-integration
 */
export function buildFormEvent(input: HashedPerson & {
  eventName: string;
  eventId: string;
  eventTime: Date;
  /** Meta's ID of the lead. */
  leadId: string;
  value?: number | null;
  currency?: string | null;
}): Record<string, unknown> {
  // Meta wants a number; a long one would lose its last digits.
  const leadId = Number.isSafeInteger(Number(input.leadId)) ? Number(input.leadId) : input.leadId;
  return {
    event_name: input.eventName,
    event_time: Math.floor(input.eventTime.getTime() / 1000),
    event_id: input.eventId,
    action_source: 'system_generated',
    user_data: { lead_id: leadId, ...personData(input) },
    custom_data: {
      event_source: 'crm',
      lead_event_source: 'CRM',
      ...(eventCarriesValue(input.eventName) && purchaseData(input)),
    },
  };
}

/**
 * An event of a landing page lead. `onPage` is the filled-in form itself, on
 * the website, with the same id as the page's Pixel; the others are stages
 * that were set later, in the CRM. Those go without the marks of
 * buildFormEvent: Meta keeps them for its own forms.
 * Spec: https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event
 */
export function buildWebEvent(input: HashedPerson & {
  eventName: string;
  onPage: boolean;
  eventId: string;
  eventTime: Date;
  /** Meta's "fbc", never hashed. Null: no ad was clicked. */
  fbc: string | null;
  visitor: WebVisitor | null;
  value?: number | null;
  currency?: string | null;
}): Record<string, unknown> {
  const { visitor, onPage } = input;
  return {
    event_name: input.eventName,
    event_time: Math.floor(input.eventTime.getTime() / 1000),
    event_id: input.eventId,
    action_source: onPage ? 'website' : 'other',
    ...(onPage && visitor?.url && { event_source_url: visitor.url }),
    user_data: {
      ...(input.fbc && { fbc: input.fbc }),
      ...personData(input),
      ...(visitor?.fbp && { fbp: visitor.fbp }),
      ...(visitor && visitor.ip !== 'unknown' && { client_ip_address: visitor.ip }),
      ...(visitor?.agent && { client_user_agent: visitor.agent }),
    },
    ...(!onPage && eventCarriesValue(input.eventName) && { custom_data: purchaseData(input) }),
  };
}

function purchaseData(input: { value?: number | null; currency?: string | null }) {
  const value = Number(input.value ?? 0);
  return {
    currency: (input.currency || 'USD').toUpperCase(),
    value: Number.isFinite(value) && value > 0 ? value : 0,
  };
}

export interface BuildEventInput {
  eventName: MetaEvent;
  /** Unique per logical event; also what we dedupe on locally. */
  eventId: string;
  eventTime: Date;
  wabaId: string;
  /** Raw, UNHASHED click id exactly as Meta delivered it. */
  ctwaClid: string;
  value?: number | null;
  currency?: string | null;
}

/**
 * Build one CTWA event. Two traps this guards against:
 *  - `ctwa_clid` must never be hashed or trimmed: Meta accepts a hashed
 *    id with a 200 and then matches nothing.
 *  - `action_source` must be `business_messaging` (not `chat`) for ad leads.
 */
export function buildCtwaEvent(input: BuildEventInput): Record<string, unknown> {
  const event: Record<string, unknown> = {
    event_name: input.eventName,
    event_time: Math.floor(input.eventTime.getTime() / 1000),
    event_id: input.eventId,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: {
      whatsapp_business_account_id: input.wabaId,
      ctwa_clid: input.ctwaClid,
    },
  };

  if (eventCarriesValue(input.eventName)) {
    event.custom_data = purchaseData(input);
  }
  return event;
}
