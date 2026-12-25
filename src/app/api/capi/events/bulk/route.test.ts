import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  contacts: [] as { id: string; lead_stage_id: string | null }[],
  inIds: [] as string[],
  dispatch: vi.fn(),
}));

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    supabase: {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: async (_col: string, ids: string[]) => {
            h.inIds = ids;
            return { data: h.contacts.filter((c) => ids.includes(c.id)), error: null };
          },
        };
        return chain;
      },
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}));

vi.mock('@/lib/capi/admin-client', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/capi/dispatch', () => ({
  dispatchLeadStageEvent: (input: unknown) => h.dispatch(input),
}));

import { POST } from './route';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const call = (body: unknown) =>
  POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })) as unknown as Promise<{
    body: { results?: Record<string, number>; error?: string };
    status: number;
  }>;

beforeEach(() => {
  h.dispatch.mockReset();
  h.contacts = [];
});

describe('POST /api/capi/events/bulk', () => {
  it('rejects bad input', async () => {
    expect((await call({})).status).toBe(400);
    expect((await call({ contact_ids: ['nope'] })).status).toBe(400);
    expect((await call({ contact_ids: Array.from({ length: 101 }, (_, i) => id(i)) })).status).toBe(400);
  });

  it('sends for each contact current stage with force, and tallies outcomes', async () => {
    h.contacts = [
      { id: id(1), lead_stage_id: 'stage-q' },
      { id: id(2), lead_stage_id: 'stage-c' },
      { id: id(3), lead_stage_id: null },
    ];
    h.dispatch.mockResolvedValueOnce({ result: 'sent', logId: 'l1' }).mockResolvedValueOnce({ result: 'duplicate' });
    const res = await call({ contact_ids: [id(1), id(2), id(3), id(1)] });
    expect(res.status).toBe(200);
    expect(h.inIds).toHaveLength(3); // de-duplicated
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    expect(h.dispatch.mock.calls[0][0]).toMatchObject({ contactId: id(1), stageId: 'stage-q', force: true, accountId: 'acc-1' });
    expect(res.body.results).toMatchObject({ sent: 1, duplicate: 1, no_event: 1 });
  });

  it('goes on when Meta is switched off: the next lead may be a Google lead', async () => {
    h.contacts = [
      { id: id(1), lead_stage_id: 's' },
      { id: id(2), lead_stage_id: 's' },
    ];
    h.dispatch.mockResolvedValue({ result: 'disabled' });
    const res = await call({ contact_ids: [id(1), id(2)] });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    expect(res.body.results?.disabled).toBe(2);
  });
});
