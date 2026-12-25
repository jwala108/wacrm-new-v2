/** One row of landing_results(), migration 120. */
export interface Result {
  landing_page_id: string
  variant: string
  source: 'meta' | 'google' | 'website'
  views: number
  visitors: number
  leads: number
}

export const sum = (rows: Result[]) => rows.reduce(
  (all, r) => ({ visitors: all.visitors + r.visitors, leads: all.leads + r.leads }), { visitors: 0, leads: 0 })

/** Of the visitors, how many became leads. Null without visitors. */
export const percent = ({ visitors, leads }: { visitors: number; leads: number }) =>
  visitors ? `${Math.min(100, Math.round((leads / visitors) * 1000) / 10)}%` : null
