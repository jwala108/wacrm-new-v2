import type { DripMessage } from '@/lib/drip/message'
import { answerFor, type Answer } from './lead'

/** What happens to the leads of one form. Kept in meta_forms.rules (migration 110). */
export interface FormRules {
  /** Null: the first lead stage. */
  stage_id: string | null
  tag_ids: string[]
  to: GiveTo
  /** For somebody who is in Contacts already. */
  keep: 'keep' | 'move' | 'quiet'
  message: DripMessage | null
  message_at: 'now' | 'hours'
  need_consent: boolean
  call_if_failed: boolean
  call_minutes: number
  automation_id: string | null
  /** Question: name, phone, email, company, show, or the id of a custom field. */
  fields: Record<string, string>
  overwrite: boolean
  ai_reads: boolean
  ifs: AnswerRule[]
}

export interface GiveTo {
  kind: 'rules' | 'person' | 'turns' | 'nobody'
  people: string[]
}

export interface AnswerRule {
  question: string
  value: string
  stage_id: string | null
  tag_id: string | null
}

export const CALL_MINUTES = [0, 10, 30, 60]
export const CONTACT_FIELDS = ['name', 'phone', 'email', 'company'] as const

export const DEFAULT_RULES: FormRules = {
  stage_id: null,
  tag_ids: [],
  to: { kind: 'rules', people: [] },
  keep: 'keep',
  message: null,
  message_at: 'hours',
  need_consent: false,
  call_if_failed: true,
  call_minutes: 0,
  automation_id: null,
  fields: {},
  overwrite: false,
  ai_reads: true,
  ifs: [],
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const id = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : null)
const ids = (value: unknown) => (Array.isArray(value) ? value.flatMap((v) => id(v) ?? []) : [])
const one = <T extends string>(value: unknown, of: readonly T[], or: T) => (of.includes(value as T) ? (value as T) : or)
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

export function readGiveTo(raw: unknown): GiveTo {
  const { kind, people } = record(raw)
  const found = ids(people)
  const chosen = one(kind, ['rules', 'person', 'turns', 'nobody'] as const, 'rules')
  // One person or several, but nobody was picked: as if not chosen.
  if ((chosen === 'person' || chosen === 'turns') && !found.length) return DEFAULT_RULES.to
  return { kind: chosen, people: chosen === 'person' ? found.slice(0, 1) : chosen === 'turns' ? found : [] }
}

/** Whatever was stored or sent, as complete rules. Unknown things are dropped. */
export function readRules(raw: unknown): FormRules {
  const r = record(raw)
  const message = record(r.message)
  const bool = (key: 'need_consent' | 'call_if_failed' | 'overwrite' | 'ai_reads') =>
    typeof r[key] === 'boolean' ? r[key] as boolean : DEFAULT_RULES[key]
  return {
    stage_id: id(r.stage_id),
    tag_ids: ids(r.tag_ids),
    to: readGiveTo(r.to),
    keep: one(r.keep, ['keep', 'move', 'quiet'], 'keep'),
    message: typeof message.template === 'string' && typeof message.language === 'string'
      ? { template: message.template, language: message.language, variables: record(message.variables) as unknown as DripMessage['variables'] }
      : null,
    message_at: one(r.message_at, ['now', 'hours'], DEFAULT_RULES.message_at),
    need_consent: bool('need_consent'),
    call_if_failed: bool('call_if_failed'),
    call_minutes: CALL_MINUTES.includes(r.call_minutes as number) ? r.call_minutes as number : 0,
    automation_id: id(r.automation_id),
    fields: Object.fromEntries(Object.entries(record(r.fields)).filter(([, to]) =>
      typeof to === 'string' && (to === 'show' || (CONTACT_FIELDS as readonly string[]).includes(to) || UUID.test(to)))) as Record<string, string>,
    overwrite: bool('overwrite'),
    ai_reads: bool('ai_reads'),
    ifs: (Array.isArray(r.ifs) ? r.ifs : []).map(record).flatMap((rule) =>
      typeof rule.question === 'string' && typeof rule.value === 'string' && rule.value.trim()
        ? [{ question: rule.question, value: rule.value.trim(), stage_id: id(rule.stage_id), tag_id: id(rule.tag_id) }]
        : []),
  }
}

/** Fields two answers go to: only one of them would be kept. */
export function sharedFields(fields: Record<string, string>): string[] {
  const used = Object.values(fields).filter((to) => to !== 'show')
  return [...new Set(used.filter((to, i) => used.indexOf(to) !== i))]
}

/** Meta writes a choice as "salaried_person", people as "Salaried person". */
const plain = (text: string) => text.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim()

/** Several choices come joined with a comma: any of them counts. */
export function answerIs(answer: string | undefined, value: string): boolean {
  if (!answer) return false
  return [answer, ...answer.split(',')].some((part) => plain(part) === plain(value))
}

/** The rules of the form for one lead, as add_form_lead() wants them. */
export function rulesFor(rules: FormRules, answers: Answer[]) {
  const fitting = rules.ifs.filter((rule) => answerIs(answerFor(answers, rule.question), rule.value))
  return {
    stage_id: fitting.find((rule) => rule.stage_id)?.stage_id ?? rules.stage_id,
    tag_ids: [...new Set([...rules.tag_ids, ...fitting.flatMap((rule) => rule.tag_id ?? [])])],
    to: rules.to,
    keep: rules.keep,
    values: Object.fromEntries(answers.flatMap(({ name, value }) =>
      UUID.test(rules.fields[name] ?? '') ? [[rules.fields[name], value]] : [])),
    overwrite: rules.overwrite,
    message: rules.message,
    message_at: rules.message_at,
    need_consent: rules.need_consent,
    call_if_failed: rules.call_if_failed,
    call_minutes: rules.call_minutes,
    automation_id: rules.automation_id,
  }
}
