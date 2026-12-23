import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * How long a `delivery_locked_at` stamp is honoured before it is read
 * as abandoned. Long enough that a legitimately slow pass is never
 * stolen from, short enough that a crashed one doesn't wedge the
 * campaign until someone touches the database.
 */
export const DELIVERY_LOCK_STALE_MS = 30 * 60 * 1000;

export async function isBroadcastDeliveryInFlight(
  db: SupabaseClient,
  broadcastId: string
): Promise<boolean> {
  const { data, error } = await db.rpc('broadcast_delivery_in_flight', {
    p_broadcast_id: broadcastId,
  });
  if (error) return false;
  return data === true;
}
