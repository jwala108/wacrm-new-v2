import type { SupabaseClient } from '@supabase/supabase-js'

import { STORE_TEMPLATES } from './templates'
import type { StoreSettings, StoreStep } from './types'

/** What the Store page starts with. The link of the product file only for who may change it. */
export interface StoreState {
  settings: Omit<StoreSettings, 'feed_token'> | null
  steps: StoreStep[]
  /** Meta's status by template name; not there: not made yet. */
  templates: Record<string, string>
  feed: string | null
}

export async function storeState(db: SupabaseClient, accountId: string, origin: string, manages: boolean): Promise<StoreState> {
  const [settings, steps, templates] = await Promise.all([
    db.from('store_settings').select('*').eq('account_id', accountId).maybeSingle(),
    db.from('store_steps').select('*').eq('account_id', accountId).order('kind').order('position'),
    db.from('message_templates').select('name, status').eq('account_id', accountId).in('name', Object.values(STORE_TEMPLATES)),
  ])
  const error = settings.error ?? steps.error ?? templates.error
  if (error) throw new Error(error.message)
  const { feed_token, ...rest } = (settings.data ?? {}) as StoreSettings
  return {
    settings: settings.data?.is_on ? rest : null,
    steps: (steps.data ?? []) as StoreStep[],
    templates: Object.fromEntries((templates.data ?? []).map((x) => [x.name, String(x.status ?? 'DRAFT').toUpperCase()])),
    feed: manages && feed_token ? `${origin}/api/store/feed/${feed_token}` : null,
  }
}
