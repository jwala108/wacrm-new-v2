import { beforeEach, describe, expect, it, vi } from 'vitest';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const SOLD = '22222222-2222-4222-8222-222222222222';
const NEW = '33333333-3333-4333-8333-333333333333';

const preview = vi.fn();
const dispatch = vi.fn();
const hasSent = vi.fn();
let current: { id: string; lead_stage_id: string | null };
const updates: unknown[] = [];

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (fn: () => unknown) => fn(),
}));
vi.mock('@/lib/capi/admin-client', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/capi/dispatch', () => ({
  previewLeadStageEvent: (a: unknown) => preview(a),
  dispatchLeadStageEvent: (a: unknown) => dispatch(a),
  hasSentPurchase: () => hasSent(),
}));
vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: (e: unknown) => {
    throw e;
  },
  requireRole: async () => {
    const b: Record<string, unknown> = {
      select: () => b,
      update: (p: unknown) => (updates.push(p), b),
      eq: () => b,
      maybeSingle: async () => ({ data: current, error: null }),
      then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r),
    };
    return { accountId: 'acc', supabase: { from: () => b } };
  },
}));

import { PUT } from './route';

const put = async (body: unknown) => {
  const res = await PUT(
    new Request('http://x', { method: 'PUT', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: CONTACT }) }
  );
  return { status: res.status, json: await res.json() };
};

const purchase = (over = {}) => ({ event: 'Purchase', earlier: [] as string[], sale: true, confirm: false, needsValue: false, ...over });

describe('PUT /api/contacts/[id]/lead-stage: Purchase amount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updates.length = 0;
    current = { id: CONTACT, lead_stage_id: NEW };
    dispatch.mockResolvedValue({ result: 'sent' });
    hasSent.mockResolvedValue(false);
  });

  it('moves the lead and says the amount is missing, without asking to confirm', async () => {
    preview.mockResolvedValue(purchase({ needsValue: true, confirm: true }));
    const { status, json } = await put({ stage_id: SOLD });
    expect(status).toBe(200);
    expect(json).toMatchObject({ stage_changed: true, needs_value: true });
    expect(updates).toEqual([{ lead_stage_id: SOLD }]);
  });

  it('asks before the earlier stages of a form lead go out, with or without an own event', async () => {
    preview.mockResolvedValue(purchase({ needsValue: true, confirm: true, earlier: ['CRM New'] }));
    expect((await put({ stage_id: SOLD })).json).toEqual({ needs_confirm: true, event: 'CRM New, Purchase' });
    preview.mockResolvedValue({ event: null, earlier: ['CRM New'], sale: false, confirm: true, needsValue: false });
    expect(await put({ stage_id: SOLD })).toMatchObject({ status: 409, json: { event: 'CRM New' } });
    expect(updates).toEqual([]);
  });

  it('sends the waiting Purchase once the amount is saved', async () => {
    current.lead_stage_id = SOLD;
    preview.mockResolvedValue(purchase());
    const { json } = await put({ lead_value: 5000 });
    expect(preview.mock.calls[0][0]).toMatchObject({ stageId: SOLD, leadValue: 5000 });
    expect(json.needs_value).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('asks first when the account confirms before sending', async () => {
    current.lead_stage_id = SOLD;
    preview.mockResolvedValue(purchase({ confirm: true }));
    expect((await put({ lead_value: 5000 })).status).toBe(409);
    expect(updates).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
    expect((await put({ lead_value: 5000, confirmed: true })).status).toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the amount of a reported sale is corrected', async () => {
    current.lead_stage_id = SOLD;
    preview.mockResolvedValue(purchase({ confirm: true }));
    hasSent.mockResolvedValue(true);
    expect((await put({ lead_value: 6000 })).status).toBe(200);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('sends nothing for an amount in a stage that reports another event', async () => {
    preview.mockResolvedValue({ event: 'LeadSubmitted', earlier: [], confirm: false, needsValue: false });
    await put({ lead_value: 5000 });
    expect(dispatch).not.toHaveBeenCalled();
  });
});
