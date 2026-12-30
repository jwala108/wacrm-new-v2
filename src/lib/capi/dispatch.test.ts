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
const sendToGoogle = vi.fn();
const askGoogle = vi.fn();
vi.mock('./google', async (original) => ({
  ...(await original<typeof import('./google')>()),
  sendToGoogle: (...a: unknown[]) => sendToGoogle(...a),
  askGoogle: (...a: unknown[]) => askGoogle(...a),
}));
const tellAboutAds = vi.fn();
vi.mock('@/lib/ads/tell', () => ({ tellAboutAds: (...a: unknown[]) => tellAboutAds(...a) }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => `dec:${s}` }));

import { MetaApiError } from '@/lib/whatsapp/meta-api';
import {
  claimLoggedEvent,
  deliverLoggedEvent,
  dispatchFirstStage,
  dispatchLeadStageEvent,
  logWebLead,
  hasSentPurchase,
  previewLeadStageEvent,
  runDueEvents,
  runDueMoves,
} from './dispatch';
import { withoutAd } from './events';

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
          updated_at: new Date().toISOString(),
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
      gte: (c: string, v: string) => (filters.push((r) => r[c] != null && String(r[c]) >= v), b),
      lte: (c: string, v: string) => (filters.push((r) => r[c] != null && String(r[c]) <= v), b),
      lt: (c: string, v: string) => (filters.push((r) => String(r[c]) < v), b),
      order: (col: string, o?: { ascending?: boolean }) => ((orderBy = { col, asc: o?.ascending !== false }), b),
      limit: (n: number) => ((lim = n), b),
      maybeSingle: () => ((single = 'maybe'), b),
      single: () => ((single = 'one'), b),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return b;
  };
  return { from, rpc: async () => ({ data: true, error: null }) } as never;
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
  [sendToGoogle, askGoogle, tellAboutAds].forEach((f) => f.mockReset());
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

  it('does nothing while the stage Meta event is switched off', async () => {
    const t = seed({
      lead_stages: [
        { id: 'st-q', account_id: ACCOUNT, meta_event: 'QualifiedLead', meta_event_enabled: false, position: 1 },
      ],
    });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('no_event');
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

  it('sends when a lead comes back from Lost, which stands last in the list', async () => {
    const t = seed();
    t.lead_stages.push({ id: 'st-lost', account_id: ACCOUNT, name: 'Lost', meta_event: null, position: 9, kind: 'closed' });
    const out = await dispatchLeadStageEvent({
      db: fakeDb(t), accountId: ACCOUNT, contactId: CONTACT, stageId: 'st-q', previousStageId: 'st-lost',
    });
    expect(out.result).toBe('sent');
  });

  it('sends the event of a move nobody pressed a button for, once', async () => {
    const t = seed();
    const at = new Date(Date.now() - 1000).toISOString();
    const move = { account_id: ACCOUNT, contact_id: CONTACT, stage_id: 'st-q', previous_stage_id: null, resolved_at: at, event_due_at: at };
    t.ai_stage_suggestions = [{ ...move, id: 'm-1', status: 'applied' }, { ...move, id: 'm-2', status: 'undone' }];
    await runDueMoves(fakeDb(t), Date.now() + 1000);
    await runDueMoves(fakeDb(t), Date.now() + 1000);
    expect(sendConversionEvents).toHaveBeenCalledTimes(1);
    expect(t.ai_stage_suggestions[0].event_due_at).toBeNull();
  });

  it.each([
    [null, 0, 0],
    [null, 300, 300],
    [7500, 300, 7500],
    [null, null, undefined],
  ])('a lead worth %s with the usual amount %s sends %s', async (lead, usual, sent) => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, value_mode: 'auto', fixed_value: usual }],
      contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', lead_value: lead }],
      deals: [],
    });
    const out = await go(fakeDb(t), 'st-c');
    expect(out.result).toBe(sent === undefined ? 'needs_value' : 'sent');
    if (sent !== undefined) expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data.value).toBe(sent);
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
    expect(await go(fakeDb(t), 'st-c')).toEqual({ result: 'needs_value' });
  });

  it('holds a Purchase back until it has an amount, then sends it', async () => {
    const t = seed();
    expect(await go(fakeDb(t), 'st-c')).toEqual({ result: 'needs_value' });
    expect(sendConversionEvents).not.toHaveBeenCalled();
    expect(t.capi_events_log).toHaveLength(0);

    t.contacts[0].lead_value = 5000;
    expect((await go(fakeDb(t), 'st-c')).result).toBe('sent');
    expect(sendConversionEvents.mock.calls[0][0].events[0].custom_data.value).toBe(5000);
  });

  it('respects a fixed amount of 0', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, value_mode: 'fixed', fixed_value: 0 }],
    });
    expect((await go(fakeDb(t), 'st-c')).result).toBe('sent');
  });
});

describe('previewLeadStageEvent', () => {
  const preview = (t: Tables, stageId: string, previousStageId?: string) =>
    previewLeadStageEvent({ db: fakeDb(t), accountId: ACCOUNT, contactId: CONTACT, stageId, previousStageId });

  it('reports the event and the confirm setting without logging anything', async () => {
    const t = seed({
      meta_capi_config: [{ account_id: ACCOUNT, dataset_id: '999999', is_enabled: true, confirm_before_send: true }],
    });
    expect(await preview(t, 'st-q')).toEqual({
      event: 'QualifiedLead',
      earlier: [],
      sale: false,
      confirm: true,
      needsValue: false,
    });
    expect(t.capi_events_log).toHaveLength(0);
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('says when a Purchase still needs its amount', async () => {
    const at = (leadValue?: number | null) =>
      previewLeadStageEvent({ db: fakeDb(seed()), accountId: ACCOUNT, contactId: CONTACT, stageId: 'st-c', leadValue });
    expect((await at())?.needsValue).toBe(true);
    expect((await at(900))?.needsValue).toBe(false);
  });

  it('knows whether a Purchase already went out', async () => {
    const t = seed();
    expect(await hasSentPurchase(fakeDb(t), ACCOUNT, CONTACT)).toBe(false);
    t.capi_events_log.push({ id: 'e', account_id: ACCOUNT, contact_id: CONTACT, event_name: 'Purchase', status: 'failed' });
    expect(await hasSentPurchase(fakeDb(t), ACCOUNT, CONTACT)).toBe(false);
    t.capi_events_log[0].status = 'sent';
    expect(await hasSentPurchase(fakeDb(t), ACCOUNT, CONTACT)).toBe(true);
  });

  it('is null when nothing would be sent', async () => {
    expect(await preview(seed(), 'st-j')).toBeNull();
    expect(await preview(seed({ contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: null }] }), 'st-q')).toBeNull();
    expect(await preview(seed(), 'st-q', 'st-c')).toBeNull();
  });
});

describe('delivery safety (audit fixes)', () => {
  const OLD = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const logRow = (over: Record<string, unknown>) => ({
    id: 'log-1',
    account_id: ACCOUNT,
    contact_id: CONTACT,
    stage_id: 'st-q',
    event_name: 'QualifiedLead',
    ctwa_clid: 'RAWCLID',
    event_time: new Date().toISOString(),
    value: null,
    currency: null,
    attempts: 1,
    ...over,
  });

  it('treats a 200 with 0 events received as a failure', async () => {
    const t = seed();
    sendConversionEvents.mockResolvedValueOnce({ eventsReceived: 0, fbtraceId: 'fb-0' });
    const out = await go(fakeDb(t), 'st-q');
    expect(out.result).toBe('failed');
    expect(t.capi_events_log[0]).toMatchObject({ status: 'failed', fbtrace_id: 'fb-0' });
    expect(String(t.capi_events_log[0].error_message)).toContain('0 events');
  });

  it('resends an event left pending by a send that died', async () => {
    const t = seed({ capi_events_log: [logRow({ status: 'pending', updated_at: OLD })] });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('sent');
    expect(sendConversionEvents).toHaveBeenCalledTimes(1);
    expect(t.capi_events_log[0].status).toBe('sent');
  });

  it('leaves a send that is still in flight alone', async () => {
    const t = seed({
      capi_events_log: [logRow({ status: 'pending', updated_at: new Date().toISOString() })],
    });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('duplicate');
    expect(sendConversionEvents).not.toHaveBeenCalled();
  });

  it('lets only one of two concurrent retries claim a failed event', async () => {
    const t = seed({ capi_events_log: [logRow({ status: 'failed', updated_at: OLD })] });
    const db = fakeDb(t);
    const [a, b] = await Promise.all([claimLoggedEvent(db, 'log-1'), claimLoggedEvent(db, 'log-1')]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(t.capi_events_log[0].status).toBe('pending');
  });

  it('never claims an event that was already sent', async () => {
    const t = seed({ capi_events_log: [logRow({ status: 'sent', updated_at: OLD })] });
    expect(await claimLoggedEvent(fakeDb(t), 'log-1')).toBeNull();
  });

  it('records when the ad click happened', async () => {
    const clickAt = '2026-12-20T08:00:00.000Z';
    const t = seed({
      contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'RAWCLID', ctwa_clid_at: clickAt, lead_value: null }],
    });
    await go(fakeDb(t), 'st-q');
    expect(t.capi_events_log[0].click_at).toBe(clickAt);
  });
});

describe('each lead goes to the company whose ad brought it', () => {
  const HOUR = 3_600_000;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const lead = (ctwa_clid: string, over: Row = {}) => ({
    lead_stages: [{
      id: 'st-q', account_id: ACCOUNT, is_default: true, position: 1, meta_event: 'QualifiedLead',
      form_event: 'Good lead', web_event: 'SiteVisit', google_event: 'g-1',
    }],
    contacts: [{ id: CONTACT, account_id: ACCOUNT, phone: '+91 98765 43210', email: 'A@x.in ', lead_value: null, ctwa_clid, ctwa_clid_at: ago(48 * HOUR), ...over }],
    ad_events: [{ id: 'g-1', account_id: ACCOUNT, platform: 'google', label: 'Qualified lead', name: '778899' }],
    google_ads_config: [{ account_id: ACCOUNT, connected_at: ago(HOUR), customer_id: '1234567890', service_email: 'a@b', service_key: 'k' }],
  });

  it('sends the chosen event of a Meta form lead with the ID of the lead', async () => {
    const t = seed(lead('lead:1234567890123456'));
    expect((await go(fakeDb(t), 'st-q')).result).toBe('sent');
    expect(sendConversionEvents.mock.calls[0][0].events[0]).toMatchObject({
      event_name: 'Good lead',
      action_source: 'system_generated',
      user_data: { lead_id: 1234567890123456, ph: [expect.stringMatching(/^[0-9a-f]{64}$/)], em: [expect.any(String)] },
      custom_data: { event_source: 'crm' },
    });
    expect(sendToGoogle).not.toHaveBeenCalled();
  });

  it('sends the chosen event of a website lead', async () => {
    const t = seed({ ...lead('fb.1.1700000000000.Abc'), form_leads: [] });
    expect((await go(fakeDb(t), 'st-q')).result).toBe('sent');
    expect(sendConversionEvents.mock.calls[0][0].events[0]).toMatchObject({ event_name: 'SiteVisit', user_data: { fbc: 'fb.1.1700000000000.Abc' } });
  });

  it('sends a Google lead to Google only, even with Meta switched off, and believes it when Google confirms', async () => {
    const t = seed({ ...lead('gclid:Goog1'), meta_capi_config: [] });
    const db = fakeDb(t);
    sendToGoogle.mockResolvedValue('req-1');
    expect((await go(db, 'st-q')).result).toBe('waiting');
    expect(sendConversionEvents).not.toHaveBeenCalled();
    expect(sendToGoogle.mock.calls[0][1]).toMatchObject({ click: 'gclid:Goog1', action: '778899' });
    expect(t.capi_events_log[0]).toMatchObject({ status: 'waiting', event_name: 'Qualified lead', google_request_id: 'req-1' });

    t.capi_events_log[0].next_try_at = ago(1000);
    askGoogle.mockResolvedValue({ state: 'taken' });
    expect(await runDueEvents(db, Date.now() + 10_000)).toBe(1);
    expect(t.capi_events_log[0]).toMatchObject({ status: 'sent', next_try_at: null });
    expect(sendToGoogle).toHaveBeenCalledTimes(1);
  });

  it('waits until Google knows a fresh click', async () => {
    const t = seed(lead('gclid:Goog1', { ctwa_clid_at: ago(HOUR) }));
    expect((await go(fakeDb(t), 'st-q')).result).toBe('waiting');
    expect(sendToGoogle).not.toHaveBeenCalled();
    expect(Date.parse(String(t.capi_events_log[0].next_try_at)) - Date.now()).toBeGreaterThan(4.9 * HOUR);
  });

  it('says so when the conversion has no ID yet, and sends it once it has', async () => {
    const t = seed(lead('gclid:Goog1'));
    t.ad_events[0].name = null;
    const db = fakeDb(t);
    expect((await go(db, 'st-q')).result).toBe('failed');
    t.ad_events[0].name = '5';
    sendToGoogle.mockResolvedValue('req-1');
    expect((await go(db, 'st-q')).result).toBe('waiting');
    expect(sendToGoogle.mock.calls[0][1].action).toBe('5');
  });

  it('tries a failed event again by itself and tells about it when that fails too', async () => {
    const t = seed({ ...lead('lead:12345678901'), notifications: [] });
    const db = fakeDb(t);
    sendConversionEvents.mockRejectedValue(new MetaApiError('Down', { code: 2, httpStatus: 500 }));
    await go(db, 'st-q');
    expect(tellAboutAds).not.toHaveBeenCalled();
    expect(t.capi_events_log[0].next_try_at).toBeTruthy();
    expect(await runDueEvents(db, Date.now() + 10_000)).toBe(0);
    t.capi_events_log[0].next_try_at = ago(1000);
    expect(await runDueEvents(db, Date.now() + 10_000)).toBe(1);
    expect(t.capi_events_log[0]).toMatchObject({ status: 'failed', attempts: 2 });
    expect(tellAboutAds).toHaveBeenCalledTimes(1);
  });

  it('never repeats a WhatsApp ad event by itself when nobody knows if Meta got it', async () => {
    const t = seed();
    sendConversionEvents.mockRejectedValueOnce(new Error('timeout'));
    await go(fakeDb(t), 'st-q');
    expect(t.capi_events_log[0]).toMatchObject({ status: 'failed', next_try_at: null });
    Object.assign(t.capi_events_log[0], { status: 'pending', updated_at: ago(HOUR) });
    await runDueEvents(fakeDb(t), Date.now() + 10_000);
    expect(t.capi_events_log[0].status).toBe('failed');
    expect(sendConversionEvents).toHaveBeenCalledTimes(1);
  });
});

describe('a Meta form lead reports every stage it reached', () => {
  const stage = (id: string, position: number, form_event: string | null, over: Row = {}) => ({
    id, account_id: ACCOUNT, position, kind: 'open', is_default: false, meta_event: null, form_event, ...over,
  });
  const form = (over: Row = {}): Tables => seed({
    lead_stages: [
      stage('new', 0, 'CRM New', { is_default: true }),
      stage('call', 1, null),
      stage('good', 2, 'CRM Good', { meta_event: 'LeadSubmitted' }),
      stage('busy', 3, 'CRM Busy', { meta_event: 'QualifiedLead' }),
      stage('lost', 4, 'CRM Lost', { kind: 'closed' }),
      stage('won', 5, 'CRM Won', { meta_event: 'Purchase' }),
    ],
    contacts: [{ id: CONTACT, account_id: ACCOUNT, ctwa_clid: 'lead:1234567890123456', lead_stage_id: 'new', lead_value: null, ...over }],
  });
  const names = () => sendConversionEvents.mock.calls.map((c) => c[0].events[0].event_name);

  it('sends the stages it jumped over first, each once, and no closed one', async () => {
    const db = fakeDb(form());
    await dispatchFirstStage(db, ACCOUNT, CONTACT);
    expect((await go(db, 'won')).result).toBe('sent');
    expect(names()).toEqual(['CRM New', 'CRM Good', 'CRM Busy', 'CRM Won']);
    await go(db, 'won');
    expect(names()).toHaveLength(4);
  });

  it('does not call a lost lead a good one', async () => {
    await go(fakeDb(form()), 'lost');
    expect(names()).toEqual(['CRM New', 'CRM Lost']);
  });

  it('counts the stages before a customer, also when that is an end stage', async () => {
    const t = form();
    t.lead_stages.find((s) => s.id === 'won')!.kind = 'closed';
    await go(fakeDb(t), 'won');
    expect(names()).toEqual(['CRM New', 'CRM Good', 'CRM Busy', 'CRM Won']);
  });

  it('reports the new lead although the stage it went to has no event', async () => {
    expect((await go(fakeDb(form()), 'call')).result).toBe('no_event');
    expect(names()).toEqual(['CRM New']);
  });

  it('reports a new form of somebody who is further along, for a form only', async () => {
    await dispatchFirstStage(fakeDb(form({ lead_stage_id: 'won' })), ACCOUNT, CONTACT);
    expect(names()).toEqual(['CRM New']);
    const t = form({ lead_stage_id: 'won', ctwa_clid: 'RAWCLID' });
    t.lead_stages[0].meta_event = 'LeadSubmitted';
    await dispatchFirstStage(fakeDb(t), ACCOUNT, CONTACT);
    expect(names()).toHaveLength(1);
  });

  it('asks before the stages it jumped over too, until they were sent', async () => {
    const t = form();
    t.meta_capi_config[0].confirm_before_send = true;
    const db = fakeDb(t);
    const look = (stageId: string) => previewLeadStageEvent({ db, accountId: ACCOUNT, contactId: CONTACT, stageId });
    expect(await look('call')).toMatchObject({ event: null, earlier: ['CRM New'], confirm: true });
    expect(await look('busy')).toMatchObject({ event: 'CRM Busy', earlier: ['CRM New', 'CRM Good'] });
    expect(sendConversionEvents).not.toHaveBeenCalled();
    await go(db, 'call');
    expect(await look('call')).toBeNull();
  });

  it('sends nothing for a move back', async () => {
    const out = await dispatchLeadStageEvent({ db: fakeDb(form()), accountId: ACCOUNT, contactId: CONTACT, stageId: 'good', previousStageId: 'won' });
    expect(out.result).toBe('skipped_backward');
    expect(names()).toEqual([]);
  });

  it('leaves a click-to-WhatsApp lead with the one event of its stage', async () => {
    await go(fakeDb(form({ ctwa_clid: 'RAWCLID' })), 'busy');
    expect(names()).toEqual(['QualifiedLead']);
    expect(sendConversionEvents.mock.calls[0][0].events[0].action_source).toBe('business_messaging');
  });
});

it('reports a landing page filled in without an ad, by the browser instead of a click', async () => {
  const at = new Date().toISOString();
  const t = seed({
    lead_stages: [{ id: 'new', account_id: ACCOUNT, is_default: true, web_event: 'Lead' }],
    contacts: [{ id: CONTACT, account_id: ACCOUNT, phone: '919876543210', ctwa_clid: null }],
    form_leads: [{ contact_id: CONTACT, leadgen_id: 'form-1', lead_at: at, web: { url: 'https://x.in/p/a', fbc: null, fbp: 'fb.1.2.3', ip: '1.2.3.4', agent: 'Safari' } }],
  });
  const db = fakeDb(t);
  const row = await logWebLead(db, { id: 'form-1', accountId: ACCOUNT, contactId: CONTACT, fbc: withoutAd('form-1'), clickAt: at, at });
  expect((await deliverLoggedEvent(db, row!)).result).toBe('sent');
  const sent = sendConversionEvents.mock.calls[0][0].events[0];
  expect(sent).toMatchObject({ event_name: 'Lead', event_id: 'form-1', action_source: 'website', event_source_url: 'https://x.in/p/a', user_data: { fbp: 'fb.1.2.3' } });
  expect(sent.user_data).not.toHaveProperty('fbc');
});
