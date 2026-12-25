import { describe, expect, it } from 'vitest'

import { buildForms, formValue, sortForms, totalOf, type FormResults } from './form-report'

const ad = (id: string, leads: number) => ({ id, name: `Ad ${id}`, leads, qualified: 0, customers: 0 })
const form = (id: string, ads: ReturnType<typeof ad>[], more = {}) =>
  ({ id, name: id, leads: ads.reduce((n, a) => n + a.leads, 0), qualified: 0, customers: 0, first_answer: null, ads, ...more })
const results = (...forms: FormResults['forms']): FormResults => ({ only_own: false, qualified_stage: 'Qualified', forms })

describe('forms report', () => {
  it('shares an ad between the forms it filled, and counts no rupee twice', () => {
    const rows = buildForms(results(form('a', [ad('1', 3), ad('2', 1)]), form('b', [ad('1', 1)]), form('c', [ad('3', 0)])), new Map([['1', 400], ['2', 50], ['3', 70]]))
    expect(rows.map((r) => [r.id, r.spent])).toEqual([['a', 350], ['b', 100], ['c', 70]])
    expect(totalOf(rows).spent).toBe(520)
    expect(formValue(rows[2], 'per_lead')).toBeNull()
  })

  it('leaves out forms without leads and spend, and shows no cost when Meta is silent', () => {
    const rows = buildForms(results(form('a', [ad('1', 2)]), form('old', [ad('9', 0)])), null)
    expect(rows.map((r) => [r.id, r.spent])).toEqual([['a', null]])
    expect(totalOf(rows).spent).toBeNull()
  })

  it('puts the cheapest first, and those without a customer last either way', () => {
    const rows = buildForms(results(
      form('dear', [ad('1', 2)], { customers: 1 }), form('none', [ad('2', 2)]), form('cheap', [ad('3', 2)], { customers: 1 }),
    ), new Map([['1', 90], ['2', 10], ['3', 30]]))
    expect(sortForms(rows, 'per_customer', false).map((r) => r.id)).toEqual(['cheap', 'dear', 'none'])
    expect(sortForms(rows, 'per_customer', true).map((r) => r.id)).toEqual(['dear', 'cheap', 'none'])
  })
})
