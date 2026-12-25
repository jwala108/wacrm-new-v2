import type { SupabaseClient } from '@supabase/supabase-js'

/** Leads that wait for a person: from drip and date messages, and stages the AI is not sure of. */
export async function countNeeds(db: SupabaseClient): Promise<number> {
  const [needs, stages] = await Promise.all([
    db.from('needs_you').select('id', { count: 'exact', head: true }).is('resolved_at', null),
    db.from('ai_stage_suggestions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ])
  if (needs.error ?? stages.error) throw needs.error ?? stages.error
  return (needs.count ?? 0) + (stages.count ?? 0)
}
