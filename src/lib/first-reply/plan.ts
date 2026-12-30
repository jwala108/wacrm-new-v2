const DAY = 1440

export interface Timing {
  wait: number
  /** 0 = Sunday. */
  days: number[]
  /** Minutes after midnight. */
  from: number
  to: number
}

export const minutesOf = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

/**
 * When the message goes, for the example on the page. Minutes since Sunday
 * 00:00, null when no working time is left inside the 24 hours. The same rule
 * as first_reply_at() in migration 196, which decides about real messages.
 */
export function planFirstReply({ wait, days, from, to }: Timing, last: number): number | null {
  const isOpen = (day: number) => days.includes(day % 7)
  const safe = last + 23 * 60
  const wanted = last + wait
  for (let day = Math.floor(wanted / DAY); day * DAY <= safe; day++) {
    const at = Math.max(wanted, day * DAY + from)
    if (isOpen(day) && at < day * DAY + to && at <= safe) return at
  }
  // The next working time is too late: take the last one before the end.
  for (let day = Math.floor(safe / DAY); day >= Math.floor(last / DAY); day--) {
    const at = Math.min(day * DAY + to - 30, safe)
    if (isOpen(day) && at >= day * DAY + from && at >= last + 60) return at
  }
  return null
}
