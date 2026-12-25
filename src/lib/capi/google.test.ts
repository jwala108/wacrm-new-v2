import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { googleLead } from '@/lib/ads/google-lead';
import { askGoogle, googleRequest, googleUserIds, readKeyFile, sendToGoogle } from './google';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const connection = { customer_id: '1234567890', login_customer_id: null, service_email: 'a@b.iam.gserviceaccount.com', key: privateKey };
const event = {
  id: 'e1', click: 'gclid:Abc', action: '55', at: new Date('2026-12-25T10:00:00Z'), value: 500, currency: 'inr',
  contact: { phone: '91 98765 43210', email: ' First.Last@Gmail.com' },
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
afterEach(() => vi.unstubAllGlobals());

describe('Google events', () => {
  it('hashes the number and the address the way Google does', () => {
    expect(googleUserIds(event.contact)).toEqual([{ emailAddress: sha('firstlast@gmail.com') }, { phoneNumber: sha('+919876543210') }]);
  });

  it('carries the click, the conversion and the amount, and no personal data next to an iPhone click', () => {
    expect(googleRequest(connection, event)).toMatchObject({
      destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '1234567890' }, productDestinationId: '55' }],
      events: [{ adIdentifiers: { gclid: 'Abc' }, transactionId: 'e1', conversionValue: 500, currency: 'INR' }],
    });
    expect(googleRequest(connection, { ...event, click: 'wbraid:X' }).events[0]).not.toHaveProperty('userData');
    expect(googleRequest(connection, { ...event, click: 'glead:L1' }).events[0]).toMatchObject({ adIdentifiers: { leadId: 'L1' } });
  });

  it('signs in with the key, sends, and reads the later answer', async () => {
    const fetch = vi.fn(async (url: string) => Response.json(
      url.includes('oauth2') ? { access_token: 'tok' }
        : url.includes('ingest') ? { requestId: 'r1' }
          : { requestStatusPerDestination: [{ requestStatus: 'FAILED', errorInfo: { errorCounts: [{ reason: 'INVALID_GCLID' }] } }] },
    ));
    vi.stubGlobal('fetch', fetch);
    expect(await sendToGoogle(connection, event)).toBe('r1');
    const [, init] = fetch.mock.calls[0] as unknown as [string, { body: URLSearchParams }];
    const [head, claim, signature] = init.body.get('assertion')!.split('.');
    expect(createVerify('RSA-SHA256').update(`${head}.${claim}`).verify(publicKey, signature, 'base64url')).toBe(true);
    expect(await askGoogle(connection, 'r1')).toEqual({ state: 'refused', reason: 'Google could not use the event: INVALID_GCLID' });
  });

  it('takes only the key file of a service account', () => {
    const file = { type: 'service_account', client_email: connection.service_email, private_key: privateKey };
    expect(readKeyFile(JSON.stringify(file))).toEqual({ email: connection.service_email, key: privateKey });
    expect(readKeyFile(JSON.stringify({ ...file, private_key: 'x' }))).toBeNull();
    expect(readKeyFile('{}')).toBeNull();
  });
});

it('reads a lead of a Google form', () => {
  expect(googleLead({
    lead_id: 'L1', form_id: 7, creative_id: 9, gcl_id: 'Goog_123',
    user_column_data: [
      { column_id: 'FULL_NAME', string_value: 'Ravi' }, { column_id: 'PHONE_NUMBER', string_value: '+91 98765 43210' },
      { column_id: '12', column_name: 'Which city?', string_value: 'Jaipur' },
    ],
  }, null)).toMatchObject({
    id: 'L1', name: 'Ravi', phone: '919876543210', ad_id: '9', web: { google: 'gclid:Goog_123' },
    answers: expect.arrayContaining([{ name: 'Which city?', value: 'Jaipur' }]),
  });
  expect(googleLead({ lead_id: 'L1' }, null)).toBeNull();
});
