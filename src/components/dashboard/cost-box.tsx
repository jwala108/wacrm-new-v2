'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Cost of one lead in a stage, with the most it may cost under it. */
export function CostBox({
  stage,
  cost,
  over,
  note,
  symbol,
  target,
  canEdit,
  picked,
  onPick,
  onTarget,
}: {
  stage: string
  cost: string
  over: boolean
  note: string
  symbol: string
  target: number | null
  canEdit: boolean
  picked: boolean
  onPick: () => void
  /** Resolves to false when it could not be saved. */
  onTarget: (target: number | null) => Promise<boolean>
}) {
  const t = useTranslations('Dashboard.ads')
  const saved = target === null ? '' : String(target)
  const [draft, setDraft] = useState(saved)

  async function save() {
    const next = draft === '' ? null : Number(draft)
    // A typo such as "1.2.3" must not wipe the target.
    if (next === target || (next !== null && !(next > 0))) return setDraft(saved)
    if (!(await onTarget(next))) setDraft(saved)
  }

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2.5 rounded-xl bg-card px-4 py-3.5 ring-1 ring-foreground/10',
        picked && 'ring-2 ring-primary',
      )}
    >
      <button
        type="button"
        onClick={onPick}
        aria-pressed={picked}
        className="flex flex-col items-start gap-2 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="w-full truncate text-[13px] text-muted-foreground">{t('costPerStage', { stage })}</span>
        <strong
          data-over={over}
          className={cn(
            'text-2xl leading-none font-semibold tracking-tight tabular-nums',
            over ? 'text-[#b42828] dark:text-status-critical' : 'text-foreground',
          )}
        >
          {cost}
        </strong>
        <span className="text-xs text-muted-foreground">{note}</span>
      </button>
      <label className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
        {t('target', { symbol })}
        <Input
          value={draft}
          inputMode="decimal"
          disabled={!canEdit}
          title={canEdit ? undefined : t('targetAdmins')}
          aria-label={t('targetFor', { stage })}
          placeholder="–"
          onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          className="h-7 w-20 px-2 text-[13px] font-semibold text-foreground"
        />
      </label>
    </div>
  )
}
