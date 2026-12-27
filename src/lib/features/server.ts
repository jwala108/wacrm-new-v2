import type { SupabaseClient } from '@supabase/supabase-js';

import { ForbiddenError } from '@/lib/auth/account';
import type { Feature } from './registry';

/**
 * False when the agency switched this off for the account. Most features stop
 * in the database (feature_switches(), migration 182); this is for the few
 * that have no switch there. Without an answer the feature keeps working.
 */
export async function featureOn(db: SupabaseClient, accountId: string, feature: Feature): Promise<boolean> {
  const { data, error } = await db.rpc('feature_on', { p_account: accountId, p_feature: feature });
  if (error) console.error('[features] feature_on:', error.message);
  return data !== false;
}

export async function requireFeature({ supabase, accountId }: { supabase: SupabaseClient; accountId: string }, feature: Feature): Promise<void> {
  if (!(await featureOn(supabase, accountId, feature))) throw new ForbiddenError('This feature is not in your plan');
}
