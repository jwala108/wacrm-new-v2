import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendConversionEvents = vi.fn();
vi.mock('@/lib/whatsapp/meta-api', async () => {
  class MetaApiError extends Error {
    code: number | null;
    details: string | null;
    fbtraceId: string | null;
    httpStatus: number;
    constructor(
      message: string,
      fields: { code?: number | null; fbtraceId?: string | null; httpStatus: number; details?: string | null }
    ) {
      super(message);
      this.code = fields.code ?? null;
      this.details = fields.details ?? null;
      this.fbtraceId = fields.fbtraceId ?? null;
      this.httpStatus = fields.httpStatus;
    }
  }
  return { MetaApiError, sendConversionEvents: (a: unknown) => sendConversionEvents(a) };
});
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => `dec:${s}` }));

import { MetaApiError } from '@/lib/whatsapp/meta-api';
import { dispatchLeadStageEvent, previewLeadStageEvent } from './dispatch';

// ---- tiny in-memory PostgREST fake --------------------------------
type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

function fakeDb(tables: Tables) {
  let seq = 0;
  const from = (name: string) => {
    const rows = (tables[name] ??= []);
    const filters: ((r: Row) => boolean)[] = [];
    let mode: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    let single: 'none' | 'maybe' | 'one' = 'none';
    let orderBy: { col: string; asc: boolean } | null = null;
    let lim = Infinity;

    const run = () => {
      if (mode === 'insert') {
        if (name === 'capi_events_log') {
          const dupe = rows.find(
            (r) =>
              payload.ctwa_clid != null &&
              r.account_id === payload.account_id &&
              r.contact_id === payload.contact_id &&
              r.event_name === payload.event_name &&
              r.ctwa_clid === payload.ctwa_clid
          );
          if (dupe) return { data: null, error: { code: '23505', message: 'dupe' } };
        }
        const row = {
          id: `id-${++seq}`,
          status: 'pending',
          attempts: 0,
          event_time: new Date().toISOString(),
          ...payload,
        };
        rows.push(row);
        return { data: single === 'none' ? [row] : row, error: null };
      }
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === 'update') {
        hit.forEach((r) => Object.assign(r, payload));
        return { data: hit, error: null };
      }
      if (orderBy) {
        const { col, asc } = orderBy;
        hit = [...hit].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      hit = hit.slice(0, lim);
      if (single === 'none') return { data: hit, error: null };
      return { data: hit[0] ?? null, error: null };
    };

    const b: Record<string, unknown> = {
      select: () => b,
      insert: (p: Row) => ((mode = 'insert'), (payload = p), b),
      update: (p: Row) => ((mode = 'update'), (payload = p), b),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
      gt: (c: string, v: number) => (filters.push((r) => Number(r[c]) > v), b),
      order: (col: string, o?: { ascending?: boolean }) => ((orderBy = { col, asc: o?.ascending !== false }), b),
      limit: (n: number) => ((lim = n), b),
      maybeSingle: () => ((single = 'maybe'), b),
      single: () => ((single = 'one'), b),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return b;
  };
  return { from } as never;
}

const ACCOUNT = 'acc-1';
const CONTACT = 'con-1';

function seed(overrides: Partial<Tables> = {}): Tables {
  return {
    lead_stages: [
      { id: 'st-q', account_id: ACCOUNT, meta_event: 'QualifiedLead', position: 1 },
      { id: 'st-j', account_id: ACCOUNT, meta_event: null, position: 2 },
      { id: 'st-c', account_id: ACCOUNT, meta_event: 'Purchase', position: 3 },
    ],
    meta_capi_config: [
      { account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, test_event_code: null },
    ],
    whatsapp_config: [{ account_id: ACCOUNT, access_token: 'tok', waba_id: 'waba-1' }],
    contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', lead_value: null }],
    accounts: [{ id: ACCOUNT, default_currency: 'INR' }],
    deals: [],
    capi_events_log: [],
    ...overrides,
  };
}

const go = (db: never, stageId: string) =>
  dispatchLeadStageEvent({ db, accountId: ACCOUNT, contactId: CONTACT, stageId });

beforeEach(() => {
  sendConversionEvents.mockReset();
  sendConversionEvents.mockResolvedValue({ eventsReceived: 1, fbtraceId: 'fb-1' });
});

describe('dispatchLeadStageEvent', () => {
  it('does nothing for a stage with no Meta event (e.g. Junk)', async () => {
    const t = seed();
    expect((await go(fakeDb(t), 'st-j')).result).toBe('no_event');
    expect(sendConversionEvents).not.toHaveBeenCalled();
    expect(t.capi_events_log).toHaveLength(0);
  });

  it('does nothing while CAPI is switched off', async () => {
    const t = seed({ meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: false }] });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('disabled');
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('sends QualifiedLead with the raw click id and logs it as sent', async () => {
    const t = seed();
    const out = await go(fakeDb(t), 'st-q');
    expect(out.result).toBe('sent');
    const call = sendConversionEvents.mock.calls[0][0];
    expect(call.datasetId).toBe('999999');
    expect(call.accessToken).toBe('dec:tok');
    expect(call.events[0]).toMatchObject({
      event_name: 'QualifiedLead',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: 'waba-1', ctwa_clid: 'RAWCLID' },
    });
    expect(t.capi_events_log[0]).toMatchObject({ status: 'sent', attempts: 1, fbtrace_id: 'fb-1' });
  });

  it('skips organic leads (no click id) and records why', async () => {
    const t = seed({ contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: null }] });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('skipped_no_clid');
    expect(sendConversionEvents).not.toHaveBeenCalled();
    expect(t.capi_events_log[0].status).toBe('skipped_no_clid');
  });

  it('never sends the same event twice for one click', async () => {
    const t = seed();
    const db = fakeDb(t);
    expect((await go(db, 'st-q')).result).toBe('sent');
    expect((await go(db, 'st-q')).result).toBe('duplicate');
    expect(sendConversionEvents).toHaveBeenCalledTimes(1);
  });

  it('uses the contact lead_value and account currency for Purchase', async () => {
    const t = seed({
      contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', lead_value: 7500 }],
    });
    await go(fakeDb(t), 'st-c');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data).toEqual({
      currency: 'INR',
      value: 7500,
    });
  });

  it('falls back to the latest non-lost deal value', async () => {
    const t = seed({
      deals: [
        { account_id: ACCOUNT, contact_id: CONTACT, value: 1200, currency: 'INR', status: 'won', updated_at: '2026-12-20' },
        { account_id: ACCOUNT, contact_id: CONTACT, value: 9999, currency: 'INR', status: 'lost', updated_at: '2026-12-21' },
      ],
    });
    await go(fakeDb(t), 'st-c');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data).toEqual({
      currency: 'INR',
      value: 1200,
    });
  });

  it('records a Meta failure and allows the stage change to retry it later', async () => {
    const t = seed();
    const db = fakeDb(t);
    sendConversionEvents.mockRejectedValueOnce(new MetaApiError('Invalid token', { code: 190, fbtraceId: 'trace-1', httpStatus: 401 }));
    const first = await go(db, 'st-q');
    expect(first.result).toBe('failed');
    expect(t.capi_events_log[0]).toMatchObject({ status: 'failed', fbtrace_id: 'trace-1' });
    expect(String(t.capi_events_log[0].error_message)).toContain('invalid or expired');

    // moving the lead into the stage again retries the same row
    expect((await go(db, 'st-q')).result).toBe('sent');
    expect(t.capi_events_log).toHaveLength(1);
    expect(t.capi_events_log[0].status).toBe('sent');
  });

  it("ignores a stage that belongs to another account", async () => {
    const t = seed({ lead_stages: [{ id: 'st-x', account_id: 'other', meta_event: 'QualifiedLead' }] });
    expect((await go(fakeDb(t), 'st-x')).result).toBe('no_event');
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('skips a move back to an earlier stage by default', async () => {
    const t = seed();
    const out = await dispatchLeadStageEvent({
      db: fakeDb(t), accountId: ACCOUNT, contactId: CONTACT, stageId: 'st-q', previousStageId: 'st-c',
    });
    expect(out.result).toBe('skipped_backward');
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('sends a backward move when the rule is off, or when forced', async () => {
    const off = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, skip_backward_moves: false }],
    });
    expect(
      (await dispatchLeadStageEvent({ db: fakeDb(off), accountId: ACCOUNT, contactId: CONTACT, stageId: 'st-q', previousStageId: 'st-c' })).result,
    ).toBe('sent');
    const forced = seed();
    expect(
      (await dispatchLeadStageEvent({ db: fakeDb(forced), accountId: ACCOUNT, contactId: CONTACT, stageId: 'st-q', previousStageId: 'st-c', force: true })).result,
    ).toBe('sent');
  });

  it('uses the fixed value in fixed mode', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, value_mode: 'fixed', fixed_value: 2500 }],
      contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', lead_value: 7500 }],
    });
    await go(fakeDb(t), 'st-c');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data).toEqual({ currency: 'INR', value: 2500 });
  });

  it('ignores the lead value in deal mode', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, value_mode: 'deal' }],
      contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', lead_value: 7500 }],
      deals: [{ account_id: ACCOUNT, contact_id: CONTACT, value: 1200, currency: 'INR', status: 'open', updated_at: '2026-12-20' }],
    });
    await go(fakeDb(t), 'st-c');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data).toEqual({ currency: 'INR', value: 1200 });
  });

  it('ignores deals in lead_value mode', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, value_mode: 'lead_value' }],
      deals: [{ account_id: ACCOUNT, contact_id: CONTACT, value: 1200, currency: 'INR', status: 'open', updated_at: '2026-12-20' }],
    });
    await go(fakeDb(t), 'st-c');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data).toEqual({ currency: 'INR', value: 0 });
  });
});

describe('previewLeadStageEvent', () => {
  const preview = (t: Tables, stageId: string, previousStageId?: string) =>
    previewLeadStageEvent({ db: fakeDb(t), accountId: ACCOUNT, contactId: CONTACT, stageId, previousStageId });

  it('reports the event and the confirm setting without logging anything', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, confirm_before_send: true }],
    });
    expect(await preview(t, 'st-q')).toEqual({ event: 'QualifiedLead', confirm: true });
    expect(t.capi_events_log).toHaveLength(0);
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('is null when nothing would be sent', async () => {
    expect(await preview(seed(), 'st-j')).toBeNull();
    expect(await preview(seed({ contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: null }] }), 'st-q')).toBeNull();
    expect(await preview(seed(), 'st-q', 'st-c')).toBeNull();
  });
});
