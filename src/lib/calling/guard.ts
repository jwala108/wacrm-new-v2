import type { SupabaseClient } from '@supabase/supabase-js'

import { isUuid } from '@/lib/api/v1/pagination'

/** The lead with the caller's own eyes: null for one of another account or another member. */
export async function visibleLead(supabase: SupabaseClient, contactId: unknown): Promise<{ id: string; phone: string | null } | null> {
  if (!isUuid(contactId)) return null
  const { data, error } = await supabase.from('contacts').select('id, phone').eq('id', contactId).maybeSingle()
  if (error) throw error
  return data
}
