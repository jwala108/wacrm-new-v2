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

const MINUTE = 60_000;
/** The CRM tries four times by itself, each time after a longer wait. */
const WAITS = [10 * MINUTE, 60 * MINUTE, 6 * 60 * MINUTE, 24 * 60 * MINUTE];

/** When to try a failed event again, or null: too often already, or too late for that company. */
export function nextTry(
  row: { attempts: number; event_time: string; click_at?: string | null },
  google: boolean,
  now = Date.now()
): string | null {
  const wait = WAITS[row.attempts];
  if (!wait) return null;
  // Meta takes an event for 7 days, Google for 90 days after the click.
  const end = google
    ? Date.parse(row.click_at ?? row.event_time) + 90 * 24 * 60 * MINUTE
    : Date.parse(row.event_time) + 7 * 24 * 60 * MINUTE;
  return now + wait < end ? new Date(now + wait).toISOString() : null;
}
