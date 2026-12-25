import { describe, expect, it } from 'vitest'

import { consentOf, isTestLead, readLead } from './lead'
import { answerIs, DEFAULT_RULES, readRules, rulesFor, sharedFields } from './rules'
import { hasStopped, runningFor } from './watch'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('readRules', () => {
  it('fills in what is missing and drops what makes no sense', () => {
    expect(readRules(null)).toEqual(DEFAULT_RULES)
    const rules = readRules({
      stage_id: 'x', tag_ids: [A, 5], to: { kind: 'person', people: [A, B] }, call_minutes: 7, keep: 'move',
      message: { template: 'hi', language: 'en' }, fields: { city: A, zip: 'nowhere', full_name: 'name' },
      ifs: [{ question: 'q', value: ' Yes ', stage_id: B }, { question: 'q', value: ' ' }, 'x'],
    })
    expect(rules).toMatchObject({
      stage_id: null, tag_ids: [A], to: { kind: 'person', people: [A] }, call_minutes: 0, keep: 'move',
      message: { template: 'hi', language: 'en', variables: {} }, fields: { city: A, full_name: 'name' },
      ifs: [{ question: 'q', value: 'Yes', stage_id: B, tag_id: null }],
    })
    expect(readRules({ to: { kind: 'turns', people: [] } }).to.kind).toBe('rules')
  })
})

describe('rulesFor', () => {
  it('lets an answer choose the stage and add tags, and sends answers to fields', () => {
    const rules = readRules({
      stage_id: A, tag_ids: [A], fields: { city: B },
      ifs: [{ question: 'job', value: 'Salaried person', stage_id: B, tag_id: B }, { question: 'job', value: 'other', stage_id: A }],
    })
    const answers = [{ name: 'job', value: 'salaried_person, retired' }, { name: 'city', value: 'Pune' }]
    expect(rulesFor(rules, answers)).toMatchObject({ stage_id: B, tag_ids: [A, B], values: { [B]: 'Pune' } })
    expect(rulesFor(rules, [])).toMatchObject({ stage_id: A, tag_ids: [A], values: {} })
  })
  it('compares like a person would', () => {
    expect(answerIs('Yes', 'yes')).toBe(true)
    expect(answerIs('yes_please', 'yes')).toBe(false)
    expect(answerIs(undefined, 'yes')).toBe(false)
  })
})

it('warns when two answers go to one field', () => {
  expect(sharedFields({ a: 'name', b: 'name', c: 'show', d: 'show', e: B })).toEqual(['name'])
})

describe('readLead with a chosen field', () => {
  const field_data = [{ name: 'full_name', values: ['Asha'] }, { name: 'number', values: ['98765 43210'] }, { name: 'phone_number', values: ['+911234567890'] }]
  it('takes the phone from there, and leaves the usual one alone', () => {
    expect(readLead({ field_data }, '91', { number: 'phone', phone_number: 'show' }).phone).toBe('919876543210')
    expect(readLead({ field_data }, '91').phone).toBe('911234567890')
    expect(readLead({ field_data }, '91', { full_name: 'company' })).toMatchObject({ name: null, company: 'Asha' })
  })
  it('keeps what was typed when it is no number', () => {
    expect(readLead({ field_data: [{ name: 'phone_number', values: ['98765 5550'] }] }, '91')).toMatchObject({ typed_phone: '98765 5550' })
  })
})

it('knows a test lead and the permission box', () => {
  expect(isTestLead([{ name: 'email', value: 'test@fb.com' }, { name: 'full_name', value: '<test lead: dummy data for full_name>' }])).toBe(true)
  expect(isTestLead([{ name: 'full_name', value: 'Asha' }])).toBe(false)
  const lead = { id: '1', created_time: '' }
  expect(consentOf(lead)).toBeNull()
  expect(consentOf({ ...lead, custom_disclaimer_responses: [{ is_checked: '1' }] })).toBe(true)
  expect(consentOf({ ...lead, custom_disclaimer_responses: [{ is_checked: '' }] })).toBe(false)
})

describe('watch', () => {
  const now = Date.parse('2026-12-25T10:00:00Z')
  it('waits ten minutes before it calls leads stopped', () => {
    expect(hasStopped({ leads_failing_since: null }, now)).toBe(false)
    expect(hasStopped({ leads_failing_since: '2026-12-25T09:55:00Z' }, now)).toBe(false)
    expect(hasStopped({ leads_failing_since: '2026-12-25T09:50:00Z' }, now)).toBe(true)
  })
  it('counts only ads of this Page that ran the whole time', () => {
    const ad = { id: '1', effective_status: 'ACTIVE', created_time: '2026-12-01T00:00:00Z', adset: { promoted_object: { page_id: 'P' } } }
    const since = now - 12 * 3_600_000
    expect(runningFor([ad], 'P', since)).toHaveLength(1)
    expect(runningFor([{ ...ad, effective_status: 'PAUSED' }, { ...ad, created_time: '2026-12-25T09:00:00Z' }, { ...ad, adset: { promoted_object: { page_id: 'X' } } }], 'P', since)).toEqual([])
  })
})
