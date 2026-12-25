import type { SupabaseClient } from '@supabase/supabase-js';

import type { LeadStage } from '@/types';

// Changes to the lead stages that take more than one write. Shared by
// Settings > Lead stages & Meta and Settings > Ad events.

export async function swapStages(db: SupabaseClient, a: LeadStage, b: LeadStage) {
  const first = await db.from('lead_stages').update({ position: b.position }).eq('id', a.id);
  if (first.error) return first;
  return db.from('lead_stages').update({ position: a.position }).eq('id', b.id);
}

/** New leads start in this stage. */
export async function makeFirstStage(db: SupabaseClient, stage: Pick<LeadStage, 'id' | 'account_id'>) {
  // Partial unique index: clear the old default first.
  const clear = await db
    .from('lead_stages')
    .update({ is_default: false })
    .eq('account_id', stage.account_id)
    .eq('is_default', true);
  if (clear.error) return clear;
  return db.from('lead_stages').update({ is_default: true }).eq('id', stage.id);
}

/** Its leads move to the first stage. */
export async function deleteStage(db: SupabaseClient, stage: LeadStage, stages: LeadStage[]) {
  const first = stages.find((s) => s.is_default);
  if (first) {
    const moved = await db.from('contacts').update({ lead_stage_id: first.id }).eq('lead_stage_id', stage.id);
    if (moved.error) return moved;
  }
  return db.from('lead_stages').delete().eq('id', stage.id);
}
