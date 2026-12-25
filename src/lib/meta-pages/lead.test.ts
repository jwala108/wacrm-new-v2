import { describe, expect, it } from 'vitest'

import { callingCodeOf, leadPhone, readLead } from './lead'

describe('leadPhone', () => {
  it.each([
    ['+91 98765 43210', '919876543210'],
    ['9876543210', '919876543210'],
    ['098765 43210', '919876543210'],
    // A mobile number that itself starts with 91.
    ['9198765432', '919198765432'],
    ['919876543210', '919876543210'],
    ['+1 415 555 0123', '14155550123'],
  ])('%s', (raw, phone) => expect(leadPhone(raw, '91')).toBe(phone))

  it('does not guess a country, or call a word a number', () => {
    expect(leadPhone('9876543210', null)).toBeNull()
    expect(leadPhone('call me', '91')).toBeNull()
    expect(leadPhone('+12', '91')).toBeNull()
    // A digit is missing.
    expect(leadPhone('98765 5550', '91')).toBeNull()
    expect(leadPhone('+91 98765 5550', '91')).toBeNull()
  })
})

it('knows the country of the business from its own number', () => {
  expect(callingCodeOf('+91 98000 12345')).toBe('91')
  expect(callingCodeOf('+971 50 123 4567')).toBe('971')
  expect(callingCodeOf(undefined)).toBeNull()
})

describe('readLead', () => {
  const lead = (fields: Record<string, string>) => ({
    id: '1', created_time: '2026-12-25T05:00:00+0000',
    field_data: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })),
  })

  it('takes the usual fields and keeps every answer', () => {
    expect(readLead(lead({ first_name: 'Asha', last_name: 'Rao', phone_number: '+919876543210', budget: '50k', note: '' }), '91')).toEqual({
      phone: '919876543210', typed_phone: '+919876543210', name: 'Asha Rao', email: null, company: null,
      answers: [
        { name: 'first_name', value: 'Asha' }, { name: 'last_name', value: 'Rao' },
        { name: 'phone_number', value: '+919876543210' }, { name: 'budget', value: '50k' },
      ],
    })
  })

  it('finds the number in a question of their own, not in a yes', () => {
    expect(readLead(lead({ 'may_we_whatsapp_you?': 'yes', 'your_mobile_no.': '9876543210' }), '91').phone).toBe('919876543210')
  })
})
