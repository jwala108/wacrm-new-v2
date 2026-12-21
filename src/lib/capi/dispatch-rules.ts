// ============================================================
// Pure send-state rules shared by the server (dispatch, retry route)
// and the browser (status line). No I/O, safe for client bundles.
// ============================================================

/**
 * A `pending` row older than this was abandoned mid-send (the background
 * task died: restart, timeout). It may be claimed and sent again. Well
 * above the 15 s Meta timeout so a live send is never claimed twice.
 */
export const STALE_PENDING_MS = 5 * 60 * 1000;

export function isStalePending(
  row: { status: string; updated_at?: string | null },
  now: Date = new Date()
): boolean {
  if (row.status !== 'pending' || !row.updated_at) return false;
  return now.getTime() - new Date(row.updated_at).getTime() > STALE_PENDING_MS;
}
