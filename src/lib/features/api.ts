import type { Feature } from './registry';

/** The feature behind an API address, most specific first. */
const API: [string, Feature | null][] = [
  ['/api/ads/report', 'ad_reports'],
  ['/api/ads/audiences', 'audiences'],
  ['/api/ads/rules', 'ad_rules'],
  ['/api/ads', 'ads'],
  // Any page tells it what happened to a lead; the company's automations go on.
  ['/api/automations/engine', null],
  ['/api/automations', 'automations'],
  ['/api/flows', 'flows'],
  ['/api/drip', 'drip'],
  ['/api/whatsapp/broadcast', 'broadcasts'],
  ['/api/calling', 'ai_calling'],
  ['/api/capi', 'capi'],
  ['/api/google-ads', 'google_ads'],
  ['/api/landing-domain', 'landing_pages'],
  ['/api/meta-pages', 'lead_forms'],
  ['/api/store/documents', 'store_documents'],
  ['/api/store/files', 'store_documents'],
  ['/api/store', 'store'],
  ['/api/account/api-keys', 'api_keys'],
];

export function featureOfApi(path: string): Feature | null {
  return API.find(([start]) => path === start || path.startsWith(`${start}/`))?.[1] ?? null;
}

/** What one member can be kept from. The rest works for the whole company, or has a switch of its own (export). */
export const MEMBER_FEATURES: readonly Feature[] = [
  'ai_calling', 'automations', 'flows', 'broadcasts', 'drip', 'date_messages', 'ads', 'ad_reports', 'audiences', 'ad_rules', 'landing_pages',
  'capi', 'google_ads', 'store', 'store_payments', 'store_documents', 'lead_forms', 'deals', 'api_keys',
];
