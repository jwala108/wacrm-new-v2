/** Soft background and dark ink for a contact without a picture. */
const TINTS = [
  "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-200",
];

/** The same contact always gets the same colour. */
export function avatarTint(contactId: string | undefined): string {
  let sum = 0;
  for (const c of contactId ?? "") sum += c.charCodeAt(0);
  return TINTS[sum % TINTS.length];
}

/** "#" for somebody known only by number. */
export function avatarInitial(name: string): string {
  const first = name.replace(/^@/, "").charAt(0).toUpperCase();
  return /[+\d]/.test(first) ? "#" : first;
}
