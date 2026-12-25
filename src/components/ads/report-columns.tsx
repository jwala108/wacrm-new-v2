'use client'

import { useState } from 'react'
import { KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Columns3 } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAuth } from '@/hooks/use-auth'
import {
  columnWidth,
  defaultColumns,
  MAX_WIDTH,
  MIN_WIDTH,
  readColumns,
  stageColumn,
  type ColumnChoice,
  type ReportColumn,
} from '@/lib/ads/columns'
import { NUMBER_GROUPS, type AdReport } from '@/lib/ads/report'
import { cn } from '@/lib/utils'

const KEY_STEP = 16

type Stages = Pick<AdReport, 'stages' | 'others'>

/** Which columns, in which order and how wide: each person's own choice, kept in this browser. */
export function useReportColumns({ stages, others }: Stages) {
  const { user } = useAuth()
  const key = `ads.columns.${user?.id ?? ''}`
  const [choice, setChoice] = useState<ColumnChoice>(() => {
    try {
      return readColumns(JSON.parse(localStorage.getItem(key) ?? 'null'), stages, others)
    } catch {
      return defaultColumns(stages)
    }
  })

  function change(next: ColumnChoice) {
    setChoice(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // The choice then lasts until the page is closed.
    }
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function move({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const at = (id: unknown) => choice.shown.indexOf(id as ReportColumn)
    change({ ...choice, shown: arrayMove(choice.shown, at(active.id), at(over.id)) })
  }

  return { choice, change, sensors, move, usual: defaultColumns(stages) }
}

export function ReportColumnChooser({ stages, others, choice, change, usual }: Stages & ReturnType<typeof useReportColumns>) {
  const t = useTranslations('Dashboard.ads')
  const [open, setOpen] = useState(false)
  const tick = (column: ReportColumn, label: string, color?: string) => {
    const shown = choice.shown.includes(column)
    return (
      <label key={column} className="flex min-h-8 cursor-pointer items-center gap-2.5">
        <Checkbox
          checked={shown}
          onCheckedChange={() =>
            change({ ...choice, shown: shown ? choice.shown.filter((c) => c !== column) : [...choice.shown, column] })
          }
          aria-label={label}
        />
        {color ? <span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden /> : null}
        <span className="truncate">{label}</span>
      </label>
    )
  }
  const group = (name: string, ticks: React.ReactNode) => (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-[13px] text-muted-foreground">{name}</legend>
      {ticks}
    </fieldset>
  )
  const { video, post, ranks, ...numbers } = NUMBER_GROUPS

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>
        <Columns3 className="size-4" aria-hidden />
        {t('columns')}
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[75vh] w-[min(46rem,calc(100vw-2rem))] gap-3 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-x-5 gap-y-4 md:grid-cols-4">
          {group(t('group.stages'), [...stages, ...others].map((s) => tick(stageColumn(s.id), s.name, s.color)))}
          {group(t('group.numbers'), [
            tick('result', t('result')),
            tick('spent', t('spentShort')),
            ...Object.values(numbers).flat().map((n) => tick(n, t(`number.${n}`))),
          ])}
          {group(t('group.video'), video.map((n) => tick(n, t(`number.${n}`))))}
          <div className="space-y-4">
            {group(t('group.post'), post.map((n) => tick(n, t(`number.${n}`))))}
            {group(t('group.ranks'), ranks.map((n) => tick(n, t(`number.${n}`))))}
          </div>
        </div>
        <p className="text-[13px] text-muted-foreground">{t('columnsHint')}</p>
        <div className="flex items-center justify-between border-t border-border pt-3">
          <Button variant="ghost" size="sm" onClick={() => change(usual)}>{t('usualColumns')}</Button>
          <Button size="sm" onClick={() => setOpen(false)}>{t('done')}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Drag the name to move the column, drag the line before it to change its width. */
export function ColumnHead({ column, label, choice, change }: {
  column: ReportColumn
  label: string
  choice: ColumnChoice
  change: (next: ColumnChoice) => void
}) {
  const t = useTranslations('Dashboard.ads')
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: column })
  const width = columnWidth(column, choice.widths)
  const [from, setFrom] = useState<{ x: number; width: number } | null>(null)
  const resize = (to: number) =>
    change({ ...choice, widths: { ...choice.widths, [column]: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, to))) } })

  return (
    <th
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', column === 'result' ? 'text-left' : 'text-right', isDragging && 'z-20 bg-muted')}
    >
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeColumn', { name: label })}
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setFrom({ x: e.clientX, width })
        }}
        onPointerMove={(e) => from && resize(from.width + from.x - e.clientX)}
        onPointerUp={() => setFrom(null)}
        onPointerCancel={() => setFrom(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') resize(width + KEY_STEP)
          if (e.key === 'ArrowRight') resize(width - KEY_STEP)
        }}
        className="absolute top-0 bottom-2 -left-1 w-3 cursor-col-resize touch-none after:absolute after:inset-y-0.5 after:left-1 after:w-px after:bg-border hover:after:bg-primary focus-visible:outline-none focus-visible:after:w-0.5 focus-visible:after:bg-primary"
      />
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        title={label}
        className={cn('max-w-full cursor-grab touch-none truncate rounded pl-3 align-bottom focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing', column === 'result' && 'pl-0')}
      >
        {label}
      </button>
    </th>
  )
}
