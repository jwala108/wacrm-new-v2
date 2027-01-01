/** Days are plain "2026-12-30" strings, so no time zone can shift them. */
export const dayInZone = (at: Date, timeZone: string) => at.toLocaleDateString('sv-SE', { timeZone })

export const utcDay = (day: string) => new Date(`${day}T00:00:00Z`)

/** Takes a month or day out of range, as Date.UTC does. */
export const isoDay = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10)

/** Tomorrow, in three days and in a week, each moved on to a weekday the business works (0 = Sunday). */
export function soonDays(today: string, openDays: number[]): { day: string; away: number }[] {
  if (!openDays.length) return []
  const start = utcDay(today).getTime()
  const after = (n: number) => new Date(start + n * 86_400_000)
  const found = [1, 3, 7].map((n) => {
    while (!openDays.includes(after(n).getUTCDay())) n++
    return n
  })
  return [...new Set(found)].map((away) => ({ day: after(away).toISOString().slice(0, 10), away }))
}
