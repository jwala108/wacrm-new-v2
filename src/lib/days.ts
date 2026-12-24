/** Days are plain "2026-12-30" strings, so no time zone can shift them. */
export const dayInZone = (at: Date, timeZone: string) => at.toLocaleDateString('sv-SE', { timeZone })

export const utcDay = (day: string) => new Date(`${day}T00:00:00Z`)

/** Takes a month or day out of range, as Date.UTC does. */
export const isoDay = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10)
