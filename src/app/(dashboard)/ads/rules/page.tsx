'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import type { RulesNow } from '@/app/api/ads/rules/route'
import { AdTabs } from '@/components/ads/ad-tabs'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { currencySymbol } from '@/lib/ads/money'
import type { AdRule } from '@/lib/ads/rules'
import { cn } from '@/lib/utils'

type Rule = Pick<AdRule, 'stage_id' | 'cost' | 'spent' | 'action'>
const FIELD = 'h-9 rounded-lg bg-primary/8 font-semibold text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
/** The same two weeks as on the server, which decides. */
const TELLS_FOR = 14 * 86_400_000

const send = (method: string, body?: unknown, query = '') =>
  fetch(`/api/ads/rules${query}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  }).then((r) => r.ok, () => false)

export default function RulesPage() {
  const t = useTranslations('Ads.rules')
  const locale = useLocale()
  const { canEditSettings, accountRole } = useAuth()
  const [now, setNow] = useState<RulesNow | 'failed' | null>(null)
  const [adding, setAdding] = useState<Rule | null>(null)
  const [saving, setSaving] = useState(false)
  // The page's own clock, read once: only the day matters.
  const [opened] = useState(() => Date.now())

  const load = useCallback(
    () => fetch('/api/ads/rules').then((r) => (r.ok ? r.json() : 'failed')).catch(() => 'failed').then(setNow),
    [],
  )
  useEffect(() => {
    if (canEditSettings) void load()
  }, [canEditSettings, load])

  async function act(method: string, body?: unknown, query?: string) {
    setSaving(true)
    const ok = await send(method, body, query)
    if (!ok) toast.error(t('failed'))
    await load()
    setSaving(false)
    return ok
  }

  if (accountRole && !canEditSettings) {
    return <div><AdTabs /><p className="py-16 text-center text-sm text-muted-foreground">{t('adminsOnly')}</p></div>
  }
  const ready = now && now !== 'failed' ? now : null
  const shared = ready ? { stages: ready.stages, symbol: currencySymbol(ready.currency ?? 'INR') } : null

  return (
    <div>
      <AdTabs />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-sm text-muted-foreground">{t('intro')}</p>
        {ready ? (
          <Button size="lg" onClick={() => setAdding({ stage_id: ready.stages[1]?.id ?? null, cost: ready.stages[1] ? 600 : null, spent: 1000, action: 'tell' })}>
            {t('new')}
          </Button>
        ) : null}
      </div>

      {now === 'failed' ? (
        <p role="alert" className="py-16 text-center text-sm text-muted-foreground">{t('loadFailed')}</p>
      ) : !ready || !shared ? (
        <Skeleton className="h-56" />
      ) : ready.rules.length === 0 ? (
        <p className="border-t border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {ready.rules.map((rule) => {
            const tellsUntil = Date.parse(rule.created_at) + TELLS_FOR
            return (
              <li key={rule.id} data-testid="ad-rule" className="flex items-start justify-between gap-4 py-6">
                <div className={cn('min-w-0 space-y-2', !rule.is_on && 'opacity-60')}>
                  <Sentence key={`${rule.cost}/${rule.spent}`} rule={rule} {...shared} disabled={saving} onChange={(change) => void act('PATCH', { id: rule.id, ...change })} />
                  <p className="text-sm text-muted-foreground">
                    {rule.would === null ? t('noAnswer') : rule.would.length ? t('would', { names: rule.would.join(', ') }) : t('wouldNone')}
                  </p>
                  {rule.action === 'off' && rule.is_on && (!ready.canChange || opened < tellsUntil) ? (
                    <p className="text-sm text-[#8a5a00] dark:text-status-warning">
                      {ready.canChange
                        ? t('firstTells', { day: new Date(tellsUntil).toLocaleDateString(locale, { day: 'numeric', month: 'long' }) })
                        : t('changesOff')}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2 pt-1.5">
                  <Button variant="ghost" size="icon" disabled={saving} aria-label={t('remove')} onClick={() => void act('DELETE', undefined, `?id=${rule.id}`)}>
                    <Trash2 className="text-muted-foreground" />
                  </Button>
                  <Switch checked={rule.is_on} disabled={saving} aria-label={t('onOff')} onCheckedChange={(is_on) => void act('PATCH', { id: rule.id, is_on })} />
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {adding && shared ? (
        <Dialog open onOpenChange={(open) => !open && setAdding(null)}>
          <DialogContent className="gap-6 p-6 sm:max-w-xl">
            <DialogHeader><DialogTitle>{t('new')}</DialogTitle></DialogHeader>
            <label className="flex items-center gap-3 text-sm font-medium">
              {t('about')}
              <select
                className={cn(FIELD, 'px-3')}
                value={adding.stage_id ? 'cost' : 'none'}
                onChange={(e) => setAdding(e.target.value === 'cost'
                  ? { ...adding, stage_id: shared.stages[1]?.id ?? shared.stages[0].id, cost: 600 }
                  : { ...adding, stage_id: null, cost: null })}
              >
                {shared.stages.length ? <option value="cost">{t('kindCost')}</option> : null}
                <option value="none">{t('kindNone')}</option>
              </select>
            </label>
            <Sentence rule={adding} {...shared} disabled={saving} onChange={(change) => setAdding({ ...adding, ...change })} />
            <DialogFooter className="border-0 bg-transparent p-0">
              <Button variant="outline" onClick={() => setAdding(null)}>{t('cancel')}</Button>
              <Button disabled={saving} onClick={async () => (await act('POST', adding)) && setAdding(null)}>{t('add')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}

/** A rule as a sentence whose amounts can be changed in place. */
function Sentence({ rule, stages, symbol, disabled, onChange }: {
  rule: Rule
  stages: RulesNow['stages']
  symbol: string
  disabled: boolean
  onChange: (change: Partial<Rule>) => void
}) {
  const t = useTranslations('Ads.rules')
  const parts = {
    stage: () => (
      <select className={cn(FIELD, 'max-w-44 px-3')} aria-label={t('stage')} disabled={disabled} value={rule.stage_id ?? ''} onChange={(e) => onChange({ stage_id: e.target.value })}>
        {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    ),
    cost: () => <Amount label={t('cost')} symbol={symbol} value={rule.cost ?? 0} disabled={disabled} onChange={(cost) => onChange({ cost })} />,
    spent: () => <Amount label={t('spent')} symbol={symbol} value={rule.spent} disabled={disabled} onChange={(spent) => onChange({ spent })} />,
    action: () => (
      <select className={cn(FIELD, 'px-3')} aria-label={t('action')} disabled={disabled} value={rule.action} onChange={(e) => onChange({ action: e.target.value as Rule['action'] })}>
        <option value="tell">{t('tell')}</option>
        <option value="off">{t('off')}</option>
      </select>
    ),
  }
  return <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">{t.rich(rule.stage_id ? 'costSentence' : 'noneSentence', parts)}</div>
}

/** Saved when the person leaves it or presses Enter, not on every key. */
function Amount({ label, symbol, value, disabled, onChange }: { label: string; symbol: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value))
  const id = useId()
  const save = () => {
    const next = Number(text)
    if (!next) setText(String(value))
    else if (next !== value) onChange(next)
  }
  return (
    <span className={cn(FIELD, 'inline-flex items-center px-3 focus-within:ring-[3px] focus-within:ring-ring/50')}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <span aria-hidden>{symbol}</span>
      <input
        id={id}
        inputMode="numeric"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 7))}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        style={{ width: `${Math.max(3, text.length) + 0.5}ch` }}
        className="bg-transparent outline-none"
      />
    </span>
  )
}
