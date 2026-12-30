import {
  ALWAYS, DEFAULT_EXAM, EXTRA_CHECKS, OWN_RULE, isAttack, isDisguise,
  type AttackId, type ExamQuestion, type ExamSettings, type Extra, type ExtraCheck,
} from './types'

// What comes from the browser or a file. No server code: the import reads its file with it.

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const isExtra = (type: unknown): type is ExtraCheck => typeof type === 'string' && Object.hasOwn(EXTRA_CHECKS, type)

export function readExtras(value: unknown): Extra[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 10) return null
  const list = value.map((c: { type?: unknown; value?: unknown }) => {
    if (!isExtra(c?.type)) return null
    const kind = EXTRA_CHECKS[c.type]
    const said = kind === 'none' ? '' : text(String(c.value ?? ''), 500)
    if (kind !== 'none' && !said) return null
    if (kind === 'number' && !(Number(said) >= 0)) return null
    return { type: c.type, value: said }
  })
  return list.every((c) => c !== null) ? (list as Extra[]) : null
}

export type QuestionInput = Pick<ExamQuestion, 'document_id' | 'attack' | 'question' | 'answer' | 'never' | 'before' | 'checks' | 'weight' | 'is_on'>

/** Null when something is missing or wrong. */
export function readQuestion(raw: unknown): QuestionInput | null {
  const q = raw as Record<string, unknown> | null
  if (!q || typeof q !== 'object') return null
  const question = text(q.question, 1_000)
  const answer = text(q.answer, 2_000)
  const checks = readExtras(q.checks)
  const attack = q.attack == null || q.attack === '' ? null : String(q.attack)
  if (!question || !answer || !checks || (attack !== null && attack !== OWN_RULE && !isAttack(attack))) return null
  const before = (Array.isArray(q.before) ? q.before : []).slice(0, 20).map((m: { role?: unknown; content?: unknown }) => ({
    role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: text(m?.content, 1_000),
  })).filter((m) => m.content)
  const weight = Number(q.weight ?? 1)
  return {
    document_id: typeof q.document_id === 'string' && q.document_id ? q.document_id : null,
    attack, question, answer, never: text(q.never, 500), before, checks,
    weight: [1, 2, 3].includes(weight) ? weight : 1,
    is_on: q.is_on !== false,
  }
}

export function readExamSettings(raw: unknown): ExamSettings | null {
  const s = raw as Partial<Record<keyof ExamSettings, unknown>> | null
  if (!s || typeof s !== 'object') return null
  const checks = (s.checks ?? {}) as Record<string, unknown>
  const attacks: Partial<Record<AttackId, number>> = {}
  for (const [id, n] of Object.entries((s.attacks ?? {}) as Record<string, unknown>)) {
    if (!isAttack(id) || !Number.isInteger(n) || Number(n) < 0 || Number(n) > 5) return null
    if (Number(n) > 0) attacks[id] = Number(n)
  }
  const repeat = Number(s.repeat ?? 1)
  if (![1, 2, 3].includes(repeat)) return null
  return {
    checks: Object.fromEntries(ALWAYS.map((id) => [id, typeof checks[id] === 'boolean' ? checks[id] : DEFAULT_EXAM.checks[id]])) as ExamSettings['checks'],
    attacks,
    disguises: Array.isArray(s.disguises) ? [...new Set(s.disguises.filter(isDisguise))] : [],
    own_rules: text(s.own_rules, 2_000),
    repeat,
  }
}
