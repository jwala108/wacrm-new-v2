import type { SpendState } from './report'

interface Counts { leads: number; qualified: number; customers: number }

/** What `form_results()` (migration 133) answers. */
export interface FormResults {
  only_own: boolean
  /** Null when no lead stage means "qualified". */
  qualified_stage: string | null
  forms: (Counts & { id: string; name: string; first_answer: number | null; ads: (Counts & { id: string; name: string | null })[] })[]
}

export interface FormRow extends Counts {
  id: string
  name: string | null
  /** Null while Meta does not tell. */
  spent: number | null
  /** Minutes until somebody answered, the one in the middle. */
  answer: number | null
  ads: Omit<FormRow, 'ads'>[]
}

export interface FormReport {
  qualified_stage: string | null
  spend: SpendState
  currency: string | null
  forms: FormRow[]
}

/** Puts the spend of each ad to its form. An ad that brought leads to two forms is shared by their number. */
export function buildForms(results: FormResults, spent: Map<string, number> | null): FormRow[] {
  const all = results.forms.flatMap((form) => form.ads)
  const share = (adId: string, leads: number, form: FormResults['forms'][number]) => {
    const total = all.filter((ad) => ad.id === adId).reduce((sum, ad) => sum + ad.leads, 0)
    if (total) return leads / total
    // Paid for, but nobody came: it goes to the first form that knows the ad.
    return results.forms.find((f) => f.ads.some((ad) => ad.id === adId)) === form ? 1 : 0
  }
  return results.forms.map((form) => {
    const ads = form.ads.map((ad) => ({
      ...ad, spent: spent && (spent.get(ad.id) ?? 0) * share(ad.id, ad.leads, form), answer: null,
    })).filter((ad) => ad.leads || ad.spent)
    return {
      id: form.id, name: form.name, leads: form.leads, qualified: form.qualified, customers: form.customers,
      answer: form.first_answer, spent: spent && ads.reduce((sum, ad) => sum + (ad.spent ?? 0), 0), ads,
    }
  }).filter((form) => form.leads || form.spent)
}

export const FORM_COLUMNS = ['leads', 'qualified', 'customers', 'spent', 'per_lead', 'per_customer', 'answer'] as const
export type FormColumn = (typeof FORM_COLUMNS)[number]

export function formValue(row: Omit<FormRow, 'ads'>, column: FormColumn): number | null {
  if (column === 'per_lead') return row.spent !== null && row.leads ? row.spent / row.leads : null
  if (column === 'per_customer') return row.spent !== null && row.customers ? row.spent / row.customers : null
  return row[column]
}

/** Most first; what something cost and how long it took: least first. Unknown always last. */
export function sortForms(rows: FormRow[], by: FormColumn, turned: boolean): FormRow[] {
  const low = (by === 'per_lead' || by === 'per_customer' || by === 'answer') !== turned
  return [...rows].sort((a, b) => {
    const x = formValue(a, by), y = formValue(b, by)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    return low ? x - y : y - x
  })
}

export function totalOf(rows: FormRow[]): Omit<FormRow, 'ads'> {
  const sum = (key: 'leads' | 'qualified' | 'customers') => rows.reduce((n, r) => n + r[key], 0)
  return {
    id: 'all', name: null, answer: null, leads: sum('leads'), qualified: sum('qualified'), customers: sum('customers'),
    spent: rows.some((r) => r.spent === null) ? null : rows.reduce((n, r) => n + r.spent!, 0),
  }
}
