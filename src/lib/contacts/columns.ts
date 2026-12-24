/** The columns of the contacts list in their usual order. Only the name always shows. */
export const COLUMNS = [
  'added',
  'name',
  'phone',
  'email',
  'company',
  'tags',
  'source',
  'stage',
  'score',
  'last',
  'event',
  'owner',
  'task',
] as const;
export type Column = (typeof COLUMNS)[number];

/** The saved order. A column it does not know yet comes after its usual neighbour. */
export function columnOrder(saved: readonly string[] | null | undefined): Column[] {
  const order = [...new Set(saved ?? [])].filter((c): c is Column => (COLUMNS as readonly string[]).includes(c));
  COLUMNS.forEach((c, i) => {
    if (!order.includes(c)) order.splice(i === 0 ? 0 : order.indexOf(COLUMNS[i - 1]) + 1, 0, c);
  });
  return order;
}
