import type { SupabaseClient } from '@supabase/supabase-js'
import { loadEmbeddingsKey } from './config'
import { indexSection, loadKnowledgeSections } from './sections'

/**
 * Rebuild the search index of one section after it changed. The text
 * itself is already saved, so a failure here is reported as `false` and
 * never undoes the save.
 */
export async function refreshSectionIndex(
  db: SupabaseClient,
  accountId: string,
  sectionId: string
): Promise<boolean> {
  try {
    const section = (await loadKnowledgeSections(db, accountId)).find((s) => s.id === sectionId)
    if (!section) return false
    const { key } = await loadEmbeddingsKey(db, accountId)
    const result = await indexSection(db, accountId, { embeddingsApiKey: key }, section)
    if (result.keywordOnly) {
      console.error('[ai knowledge] embedding failed, keyword search only:', result.embedError)
    }
    return true
  } catch (err) {
    console.error('[ai knowledge] indexing failed:', err)
    return false
  }
}
