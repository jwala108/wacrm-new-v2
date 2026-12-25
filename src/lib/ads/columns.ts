import { NUMBER_GROUPS, type AdLeads, type NumberKey } from './report'

/** `stage:<id>` is a lead stage of the account; the rest are the same for everybody. */
export type ReportColumn = 'result' | 'spent' | NumberKey | `stage:${string}`

export interface ColumnChoice {
  /** In the order of the table. */
  shown: ReportColumn[]
  /** Pixels, for the columns somebody made wider or narrower. */
  widths: Record<string, number>
}

const STAGES_AT_FIRST = 3
export const MIN_WIDTH = 72
export const MAX_WIDTH = 480

export const stageColumn = (id: string): ReportColumn => `stage:${id}`

export function columnWidth(column: ReportColumn, widths: ColumnChoice['widths']): number {
  return widths[column] ?? (column === 'result' ? 220 : column === 'spent' ? 96 : column.startsWith('stage:') ? 136 : 112)
}

export function defaultColumns(stages: AdLeads['stages']): ColumnChoice {
  return { shown: ['result', 'spent', ...stages.slice(0, STAGES_AT_FIRST).map((s) => stageColumn(s.id))], widths: {} }
}

/** What was kept, without the stages that are gone since and without junk. */
export function readColumns(kept: unknown, stages: AdLeads['stages'], others: AdLeads['others']): ColumnChoice {
  const { shown, widths } = (kept ?? {}) as Partial<ColumnChoice>
  if (!Array.isArray(shown)) return defaultColumns(stages)
  const known = new Set<unknown>([
    'result', 'spent', ...Object.values(NUMBER_GROUPS).flat(), ...[...stages, ...others].map((s) => stageColumn(s.id)),
  ])
  return {
    shown: [...new Set(shown)].filter((c) => known.has(c)),
    widths: Object.fromEntries(
      Object.entries(widths ?? {}).filter(([c, w]) => known.has(c) && w >= MIN_WIDTH && w <= MAX_WIDTH),
    ),
  }
}
