/** A date as `<input type="datetime-local">` wants it, in the viewer's own time zone. */
export function toLocalInput(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

/** The next full hour that is at least `minutes` away. */
export function nextFullHour(minutes = 30, now: Date = new Date()): Date {
  const at = new Date(now.getTime() + minutes * 60_000)
  if (at.getMinutes() > 0 || at.getSeconds() > 0 || at.getMilliseconds() > 0) {
    at.setHours(at.getHours() + 1, 0, 0, 0)
  }
  return at
}
