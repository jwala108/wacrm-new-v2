import { createHash, createSign } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { featureOn } from '@/lib/features/server';
import { decrypt } from '@/lib/whatsapp/encryption';
import { splitGoogleClick } from './events';

// ============================================================
// Sends a conversion to Google Ads through the Data Manager API, as a service
// account that the customer added to their Google Ads account.
//
// Specs: https://developers.google.com/data-manager/api/reference/rest/v1/events/ingest
//        https://developers.google.com/identity/protocols/oauth2/service-account
// ============================================================

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://datamanager.googleapis.com/v1';
const SCOPE = 'https://www.googleapis.com/auth/datamanager';

export interface GoogleConnection {
  customer_id: string;
  login_customer_id: string | null;
  service_email: string;
  /** PEM, not encrypted. */
  key: string;
}

export class GoogleError extends Error {}

export async function googleConnection(db: SupabaseClient, accountId: string): Promise<GoogleConnection | null> {
  const { data } = await db
    .from('google_ads_config')
    .select('customer_id, login_customer_id, service_email, service_key, connected_at')
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data?.connected_at || !data.customer_id || !data.service_email || !data.service_key) return null;
  if (!(await featureOn(db, accountId, 'google_ads'))) return null;
  return {
    customer_id: data.customer_id,
    login_customer_id: data.login_customer_id ?? null,
    service_email: data.service_email,
    key: decrypt(data.service_key),
  };
}

/** The two things we need out of the key file that Google hands out. Null when it is another file. */
export function readKeyFile(text: string): { email: string; key: string } | null {
  try {
    const file = JSON.parse(text) as Record<string, unknown>;
    const email = file.client_email;
    const key = file.private_key;
    if (file.type !== 'service_account' || typeof email !== 'string' || typeof key !== 'string') return null;
    if (!/^[^@\s]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(email)) return null;
    createSign('RSA-SHA256').update('x').sign(key);
    return { email, key };
  } catch {
    return null;
  }
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

async function answer(response: Response): Promise<Record<string, unknown>> {
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok) return data;
  const error = data.error as { message?: string; details?: { reason?: string; fieldViolations?: { description?: string }[] }[] } | string | undefined;
  const said = typeof error === 'string'
    ? `${error}: ${String(data.error_description ?? '')}`
    : [error?.message, ...(error?.details ?? []).flatMap((d) => [d.reason, ...(d.fieldViolations ?? []).map((f) => f.description)])]
        .filter(Boolean).join('. ');
  throw new GoogleError(`[Google ${response.status}] ${said || 'no reason given'}`);
}

async function accessToken(connection: Pick<GoogleConnection, 'service_email' | 'key'>): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claim = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: connection.service_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600,
  })}`;
  const signature = createSign('RSA-SHA256').update(claim).sign(connection.key).toString('base64url');
  const data = await answer(await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claim}.${signature}` }),
    signal: AbortSignal.timeout(15_000),
  }));
  if (typeof data.access_token !== 'string') throw new GoogleError('Google gave no access token');
  return data.access_token;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Google matches the hash letter by letter, so the text before it has to look its way. */
export function googleUserIds(contact: { phone?: string | null; email?: string | null }) {
  const digits = (contact.phone ?? '').replace(/\D/g, '');
  const [name, domain] = (contact.email ?? '').trim().toLowerCase().split('@');
  const gmail = domain === 'gmail.com' || domain === 'googlemail.com';
  return [
    ...(name && domain ? [{ emailAddress: sha256(`${gmail ? name.replaceAll('.', '') : name}@${domain}`) }] : []),
    ...(digits ? [{ phoneNumber: sha256(`+${digits}`) }] : []),
  ];
}

export interface GoogleEvent {
  /** Google counts one conversion for each. */
  id: string;
  /** As in contacts.ctwa_clid: 'gclid:…'. Null only for a test. */
  click: string | null;
  /** The ID of the conversion action. */
  action: string;
  at: Date;
  value: number | null;
  currency: string | null;
  contact: { phone?: string | null; email?: string | null };
}

export function googleRequest(connection: Omit<GoogleConnection, 'key' | 'service_email'>, event: GoogleEvent, test = false) {
  const click = event.click ? splitGoogleClick(event.click) : null;
  const account = (accountId: string) => ({ accountType: 'GOOGLE_ADS', accountId });
  // Google takes no personal data next to these two clicks from iPhones.
  const userIds = click?.type === 'gbraid' || click?.type === 'wbraid' ? [] : googleUserIds(event.contact);
  return {
    destinations: [{
      operatingAccount: account(connection.customer_id),
      ...(connection.login_customer_id && { loginAccount: account(connection.login_customer_id) }),
      productDestinationId: event.action,
    }],
    encoding: 'HEX',
    events: [{
      ...(click && { adIdentifiers: { [click.type]: click.id } }),
      transactionId: event.id,
      eventTimestamp: event.at.toISOString(),
      eventSource: 'OTHER',
      ...(event.value != null && { conversionValue: event.value, currency: (event.currency || 'USD').toUpperCase() }),
      ...(userIds.length > 0 && { userData: { userIdentifiers: userIds } }),
    }],
    validateOnly: test,
  };
}

/** Hands the event over. Google says later, under the returned ID, if it could use it. */
export async function sendToGoogle(connection: GoogleConnection, event: GoogleEvent, test = false): Promise<string | null> {
  const token = await accessToken(connection);
  const data = await answer(await fetch(`${API}/events:ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(googleRequest(connection, event, test)),
    signal: AbortSignal.timeout(20_000),
  }));
  return typeof data.requestId === 'string' ? data.requestId : null;
}

export type GoogleVerdict = { state: 'taken' | 'working' } | { state: 'refused'; reason: string };

export async function askGoogle(connection: GoogleConnection, requestId: string): Promise<GoogleVerdict> {
  const token = await accessToken(connection);
  const data = await answer(await fetch(`${API}/requestStatus:retrieve?requestId=${encodeURIComponent(requestId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  }));
  const [result] = (data.requestStatusPerDestination ?? []) as {
    requestStatus?: string;
    errorInfo?: { errorCounts?: { reason?: string }[] };
  }[];
  if (result?.requestStatus === 'SUCCESS') return { state: 'taken' };
  if (result?.requestStatus === 'FAILED' || result?.requestStatus === 'PARTIAL_SUCCESS') {
    const reasons = (result.errorInfo?.errorCounts ?? []).map((e) => e.reason).filter(Boolean).join(', ');
    return { state: 'refused', reason: `Google could not use the event: ${reasons || 'no reason given'}` };
  }
  return { state: 'working' };
}
