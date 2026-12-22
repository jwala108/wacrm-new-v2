// Manual follow-up date helpers (migration 076). The column is a DATE
// (`YYYY-MM-DD`), so comparisons are plain string comparisons against
// today's local date — no UTC shift that could move a date by a day.

export type FollowUpStatus = 'overdue' | 'today' | 'upcoming';

/** Local calendar date as YYYY-MM-DD. */
export function isoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function followUpStatus(
  date: string | null | undefined,
  today: string = isoDate()
): FollowUpStatus | null {
  if (!date) return null;
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return 'upcoming';
}

export function formatFollowUpDate(date: string, locale?: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
