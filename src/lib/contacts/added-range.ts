/** Which day a contact was added: one of these, or "2026-12-01..2026-12-10" with either side left out. */
export const ADDED_PRESETS = ['today', 'yesterday', '7d', '30d', 'month'] as const;
export type AddedPreset = (typeof ADDED_PRESETS)[number];

const DATES = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/;

export function isAdded(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ((ADDED_PRESETS as readonly string[]).includes(value) || (value !== '..' && DATES.test(value)))
  );
}

export function addedDates(added: string | null): { from: string; to: string } {
  const [, from = '', to = ''] = added?.match(DATES) ?? [];
  return { from, to };
}

/** From the first moment up to, but not including, the last, in the viewer's own days. */
export function addedRange(added: string | null, now = new Date()): { from: string | null; before: string | null } {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).toISOString();
  switch (added) {
    case null:
      return { from: null, before: null };
    case 'today':
      return { from: day(0), before: null };
    case 'yesterday':
      return { from: day(-1), before: day(0) };
    case '7d':
      return { from: day(-6), before: null };
    case '30d':
      return { from: day(-29), before: null };
    case 'month':
      return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), before: null };
  }
  const { from, to } = addedDates(added);
  const start = (date: string, plus: number) => {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d + plus).toISOString();
  };
  return { from: from ? start(from, 0) : null, before: to ? start(to, 1) : null };
}
