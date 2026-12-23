import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { isBroadcastDeliveryInFlight } from './broadcast-delivery-lease';

function rpcDb(response: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => response);
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

describe('isBroadcastDeliveryInFlight', () => {
  it('trusts the database clock', async () => {
    const { db, rpc } = rpcDb({ data: true, error: null });
    expect(await isBroadcastDeliveryInFlight(db, 'bc-1')).toBe(true);
    expect(rpc).toHaveBeenCalledWith('broadcast_delivery_in_flight', { p_broadcast_id: 'bc-1' });
  });

  it('falls back to showing Resume when the check fails', async () => {
    const { db } = rpcDb({ data: null, error: { message: 'boom' } });
    expect(await isBroadcastDeliveryInFlight(db, 'bc-1')).toBe(false);
  });
});
