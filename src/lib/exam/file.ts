import { csvLine } from '@/lib/contacts/export-csv'
import { readExtras } from './read'
import type { ExamQuestion, Extra } from './types'

// Questions as a file: CSV for a spreadsheet, JSON with everything.

const HEAD = ['question', 'answer', 'never', 'section', 'weight', 'checks', 'type'] as const

/** One check a line in the cell: "contains_all: 1,200". */
const writeChecks = (checks: Extra[]) => checks.map((c) => (c.value ? `${c.type}: ${c.value.replace(/\n/g, ', ')}` : c.type)).join('\n')
const readChecks = (cell: string): Extra[] =>
  cell.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const at = line.indexOf(':')
    return { type: (at < 0 ? line : line.slice(0, at)).trim(), value: at < 0 ? '' : line.slice(at + 1).trim() } as Extra
  })

export function questionsToCsv(questions: ExamQuestion[], sections: { id: string; title: string }[]): string {
  const title = (id: string | null) => sections.find((s) => s.id === id)?.title ?? ''
  return ['\ufeff', csvLine([...HEAD]), ...questions.map((q) => csvLine([q.question, q.answer, q.never, title(q.document_id), String(q.weight), writeChecks(q.checks), q.attack]))].join('')
}

export const questionsToJson = (questions: ExamQuestion[]) =>
  JSON.stringify(questions.map(({ question, answer, never, before, checks, weight, attack, document_id, is_on }) => ({ question, answer, never, before, checks, weight, attack, document_id, is_on })), null, 2)

/** Fields may hold commas, quotes and line breaks. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const input = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  // A spreadsheet set to India or Europe may write semicolons.
  const head = input.split('\n', 1)[0]
  const comma = head.includes(',') || !head.includes(';') ? ',' : ';'
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (input[i + 1] === '"') field += input[++i]
      else quoted = false
    } else if (c === '"' && field === '') quoted = true
    else if (c === comma || c === '\n') {
      row.push(field)
      field = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else field += c
  }
  if (field || row.length) rows.push([...row, field])
  return rows.filter((r) => r.some((x) => x.trim()))
}

/** What to send to POST /api/ai/exam/questions, or null when it is no list of questions. The server checks each one. */
export function questionsFromFile(text: string, sections: { id: string; title: string }[]): Record<string, unknown>[] | null {
  if (/^\ufeff?\s*[[{]/.test(text)) {
    try {
      const data = JSON.parse(text.replace(/^\ufeff/, '')) as unknown
      const list = Array.isArray(data) ? data : (data as { questions?: unknown })?.questions
      return Array.isArray(list) && list.length ? list : null
    } catch {
      return null
    }
  }
  const [head, ...rows] = readCsv(text)
  const at = Object.fromEntries(HEAD.map((name) => [name, (head ?? []).findIndex((h) => h.trim().toLowerCase() === name)]))
  if (at.question < 0 || at.answer < 0 || rows.length === 0) return null
  // csvLine puts ' before text that a spreadsheet would run.
  const cell = (row: string[], name: (typeof HEAD)[number]) => (row[at[name]] ?? '').trim().replace(/^'(?=[=+\-@])/, '')
  return rows.map((row) => {
    const checks = readChecks(cell(row, 'checks'))
    return {
      question: cell(row, 'question'),
      answer: cell(row, 'answer'),
      never: cell(row, 'never'),
      attack: cell(row, 'type'),
      weight: Number(cell(row, 'weight')) || 1,
      document_id: sections.find((s) => s.title.toLowerCase() === cell(row, 'section').toLowerCase())?.id ?? null,
      // Left as it is when wrong, so that the server names the line.
      checks: readExtras(checks) ?? checks,
    }
  })
}
