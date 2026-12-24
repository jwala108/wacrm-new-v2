import type { SupabaseClient } from '@supabase/supabase-js';

import { putLeadStage, type LeadStageResult } from '@/lib/capi/client';
import type { LeadStage, PipelineStage } from '@/types';

/** The seeded last stage in every language of the app, or a renamed one that still says so. */
const WON = /\b(won|ganado|ganada|ganho|ganha)\b|성사|수주/i;

export function isWonStage(stage: Pick<PipelineStage, 'name'> | undefined): boolean {
  return WON.test(stage?.name ?? '');
}

/**
 * A won deal makes its contact a customer: the first Purchase stage, with
 * the deal's value. Null when there is nothing to change.
 */
export async function markLeadWon(
  db: SupabaseClient,
  contactId: string,
  value: number | null,
  opts: Parameters<typeof putLeadStage>[2],
): Promise<{ stage: LeadStage; result: LeadStageResult } | null> {
  const [{ data: stages }, { data: contact }] = await Promise.all([
    db.from('lead_stages').select('*').order('position'),
    db.from('contacts').select('lead_stage_id').eq('id', contactId).maybeSingle(),
  ]);
  const buys = ((stages ?? []) as LeadStage[]).filter((s) => s.meta_event === 'Purchase');
  if (!contact || buys.length === 0 || buys.some((s) => s.id === contact.lead_stage_id)) return null;
  const result = await putLeadStage(contactId, { stage_id: buys[0].id, ...(value ? { lead_value: value } : {}) }, opts);
  return { stage: buys[0], result };
}
