import { describe, expect, it } from 'vitest'

import { otherContact, searchPattern } from './join'

describe('joining contacts', () => {
  it('offers only somebody who can be the same person', () => {
    expect(otherContact({ phone: '', instagram_id: '1' }, { phone: '919876555501' })).toBe(true)
    expect(otherContact({ phone: '', instagram_id: '1' }, { phone: '', messenger_id: '2' })).toBe(true)
    expect(otherContact({ phone: '1', instagram_id: null }, { phone: '2' })).toBe(false)
    expect(otherContact({ phone: '', instagram_id: '1' }, { phone: '2', instagram_id: '3' })).toBe(false)
  })

  it('searches by name and number, and lets nobody write a filter', () => {
    expect(searchPattern('a')).toBeNull()
    expect(searchPattern('Neha')).toBe('name.ilike.*Neha*,instagram_username.ilike.*Neha*')
    expect(searchPattern('98765 55501')).toContain('phone_normalized.like.*9876555501*')
    expect(searchPattern('x),id.neq.(1')).not.toMatch(/[()]/)
  })
})
