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

/** Events that carry `custom_data.value` / `currency`. */
export function eventCarriesValue(event: MetaEvent): boolean {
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

/** The click of an ad that led to a landing page, not to WhatsApp. */
export const isWebClick = (click: string | null | undefined) => Boolean(click?.startsWith('fb.'));

/**
 * An event of a landing page lead. `Lead` is the filled-in form itself, on the
 * website, with the same id as the page's Pixel; the others are stages that
 * were set later, in the CRM.
 * Spec: https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event
 */
export function buildWebEvent(input: {
  eventName: MetaEvent | 'Lead';
  eventId: string;
  eventTime: Date;
  /** Meta's "fbc", never hashed. */
  fbc: string;
  /** SHA-256 of the digits with country code. */
  phoneHash: string | null;
  visitor: WebVisitor | null;
  value?: number | null;
  currency?: string | null;
}): Record<string, unknown> {
  const { visitor } = input;
  const onPage = input.eventName === 'Lead';
  return {
    event_name: input.eventName,
    event_time: Math.floor(input.eventTime.getTime() / 1000),
    event_id: input.eventId,
    action_source: onPage ? 'website' : 'system_generated',
    ...(onPage && visitor?.url && { event_source_url: visitor.url }),
    user_data: {
      fbc: input.fbc,
      ...(input.phoneHash && { ph: [input.phoneHash] }),
      ...(visitor?.fbp && { fbp: visitor.fbp }),
      ...(visitor && visitor.ip !== 'unknown' && { client_ip_address: visitor.ip }),
      ...(visitor?.agent && { client_user_agent: visitor.agent }),
    },
    ...(!onPage && {
      custom_data: {
        event_source: 'crm',
        lead_event_source: 'WACRM',
        ...(input.eventName === 'Purchase' && purchaseData(input)),
      },
    }),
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
