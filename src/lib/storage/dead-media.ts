import type { SupabaseClient } from '@supabase/supabase-js'

import { parseMediaUrl } from './media-ref'

/** Deletes the chat files of leads that were deleted for good (migration 203). */
export async function removeDeadMedia(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('take_dead_media', { p_limit: 500 })
  if (error) {
    console.error('[media] take_dead_media failed:', error.message)
    return
  }
  const dead = data as { id: number; url: string }[]
  if (dead.length === 0) return
  const paths = dead.flatMap(({ url }) => parseMediaUrl(url)?.path ?? [])
  if (paths.length > 0) {
    const { error: failed } = await db.storage.from('chat-media').remove(paths)
    // The notes stay, so the next run tries again.
    if (failed) {
      console.error('[media] files not deleted:', failed.message)
      return
    }
  }
  const { error: left } = await db.from('dead_media').delete().in('id', dead.map((d) => d.id))
  if (left) console.error('[media] notes not cleared:', left.message)
}
