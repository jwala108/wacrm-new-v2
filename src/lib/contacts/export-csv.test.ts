import { describe, expect, it } from 'vitest'

import { csvLine } from './export-csv'
import { parseContactCsv } from './parse-contact-csv'

describe('csvLine', () => {
  it('quotes, and keeps formulas from running', () => {
    expect(csvLine(['a "b", c', null, '=1+1', '@x', '-2'])).toBe(
      '"a ""b"", c","","\'=1+1","\'@x","\'-2"\r\n',
    )
  })
  it('can be imported again', () => {
    const file =
      '\uFEFF' +
      csvLine(['phone', 'name', 'email', 'company', 'tags']) +
      csvLine(['+919876543210', 'Asha, R', 'a@b.c', '', 'vip; new'])
    expect(parseContactCsv(file).rows).toEqual([
      { phone: '+919876543210', name: 'Asha, R', email: 'a@b.c', company: undefined, tagNames: ['vip', 'new'] },
    ])
  })
})
