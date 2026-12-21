import type { CapiEventLog } from '@/types';

/**
 * "₹5,000" for a Purchase-style event with a value, null otherwise.
 * Falls back to a plain number when the currency code is unknown to Intl.
 */
export function formatEventValue(
  value: number | null | undefined,
  currency: string | null | undefined,
  locale: string,
): string | null {
  if (value == null || !Number.isFinite(Number(value)) || Number(value) <= 0) return null;
  const n = Number(value);
  if (currency) {
    try {
      return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        maximumFractionDigits: n % 1 === 0 ? 0 : 2,
      }).format(n);
    } catch {
      // Unknown currency code: show the number and the code.
    }
  }
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
  return currency ? `${plain} ${currency}` : plain;
}

/** Newest event per contact, from rows in any order. */
export function latestEventByContact(
  rows: Pick<CapiEventLog, 'contact_id' | 'created_at'>[],
): Map<string, number> {
  const best = new Map<string, number>();
  rows.forEach((row, i) => {
    const prev = best.get(row.contact_id);
    if (prev === undefined || rows[prev].created_at < row.created_at) {
      best.set(row.contact_id, i);
    }
  });
  return best;
}
