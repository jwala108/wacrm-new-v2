'use client'

import type { ReactNode } from 'react'

import { Card } from '@/components/ui/card'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** One colour per meaning, the same in every chart of the dashboard. */
export const COLOR = {
  bot: 'bg-primary',
  you: 'bg-[#00a383]',
  meta: 'bg-[#257de0] text-white',
  google: 'bg-[#188038] text-white',
  direct: 'bg-[#f47230] text-[#1b1e27]',
  rest: 'bg-[#d5d8df] text-[#1b1e27]',
  sent: 'bg-[#0b7f0b] text-white',
  bad: 'bg-[#c43232] text-white',
  won: 'bg-[#1757ac] text-white',
  talking: 'bg-[#9dc8f7] text-[#1b1e27]',
} as const

export function Panel({
  title,
  aside,
  className,
  children,
}: {
  title: ReactNode
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Card className={cn('gap-3 px-4', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </Card>
  )
}

export function Big({ value, note }: { value: ReactNode; note?: ReactNode }) {
  return (
    <p className="flex items-baseline gap-2">
      <span className="text-3xl leading-none font-semibold tracking-tight text-foreground tabular-nums">{value}</span>
      {note ? <span className="text-sm text-muted-foreground">{note}</span> : null}
    </p>
  )
}

export function Legend({ items, className }: { items: { color: string; label: string }[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground', className)}>
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-[3px]', item.color)} aria-hidden />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

export function Hint({ text, className, style, children }: {
  text: string
  className?: string
  style?: React.CSSProperties
  children?: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={className} style={style} />}>{children}</TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

export interface Part {
  key: string
  value: number
  color: string
  hint: string
}

/** One bar cut into parts, each with its number inside. */
export function SplitBar({ parts, className, width }: { parts: Part[]; className?: string; width?: number }) {
  const shown = parts.filter((p) => p.value > 0)
  if (shown.length === 0) return <div className={cn('h-6 rounded bg-muted', className)} />
  return (
    <div className={cn('flex h-6 gap-0.5', className)} style={width === undefined ? undefined : { width: `${width}%` }}>
      {shown.map((p) => (
        <Hint
          key={p.key}
          text={p.hint}
          className={cn('flex min-w-6 items-center rounded px-1.5 text-xs font-semibold tabular-nums', p.color)}
          style={{ flex: `${p.value} 1 0` }}
        >
          {p.value}
        </Hint>
      ))}
    </div>
  )
}

export interface Bar {
  key: string
  label: string
  hint: string
  /** Bottom part first. */
  parts: { value: number; color: string }[]
}

const BAR_PX = 88

export function StackedBars({ bars, label, numbers = 'top' }: { bars: Bar[]; label: string; numbers?: 'top' | 'all' }) {
  const sums = bars.map((b) => b.parts.reduce((n, p) => n + p.value, 0))
  const most = Math.max(...sums, 1)
  // More labels than fit would run into each other.
  const every = bars.length > 8 ? 3 : 1
  return (
    <div role="img" aria-label={label}>
      <div className="flex h-28 items-end gap-1.5 border-b border-border">
        {bars.map((b, i) => (
          <Hint key={b.key} text={b.hint} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            <span className="text-xs font-semibold text-foreground tabular-nums">
              {sums[i] > 0 && (numbers === 'all' || sums[i] === most) ? sums[i] : ''}
            </span>
            <span className="mt-0.5 flex w-full max-w-6 flex-col-reverse overflow-hidden rounded-t">
              {b.parts.map((p, n) => (
                <span
                  key={n}
                  className={p.color}
                  style={{ height: p.value ? Math.max(3, (p.value / most) * BAR_PX) : 0 }}
                />
              ))}
            </span>
          </Hint>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5 text-xs text-muted-foreground" aria-hidden>
        {bars.map((b, i) => (
          <span key={b.key} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
            {i % every === 0 ? b.label : ''}
          </span>
        ))}
      </div>
    </div>
  )
}
