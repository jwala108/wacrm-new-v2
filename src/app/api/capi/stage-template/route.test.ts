import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError, requireRole } from '@/lib/auth/account';
import { hasMinRole, type AccountRole } from '@/lib/auth/roles';

const rpc = vi.fn();
vi.mock('@/lib/capi/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: vi.fn(),
}));

import { POST } from './route';

function applyAs(role: AccountRole) {
  vi.mocked(requireRole).mockImplementation(async (min) => {
    if (!hasMinRole(role, min)) throw new ForbiddenError('no');
    return { accountId: 'acc-1' } as Awaited<ReturnType<typeof requireRole>>;
  });
  return POST(
    new Request('http://test/api/capi/stage-template', {
      method: 'POST',
      body: JSON.stringify({ template: 'general' }),
    })
  );
}

describe('POST /api/capi/stage-template', () => {
  beforeEach(() => rpc.mockReset().mockResolvedValue({ error: null }));

  it('refuses an admin and leaves the stages alone', async () => {
    expect((await applyAs('admin')).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('lets the owner replace the stages', async () => {
    expect((await applyAs('owner')).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
  });
});
