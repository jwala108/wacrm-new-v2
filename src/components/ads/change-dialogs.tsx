'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { costPerDay, type AdEntity, type Change } from '@/lib/ads/control'

const DAYS_A_MONTH = 30

/** Asks Meta for one change. The screen changes only when Meta said yes. */
export function useAdChange({ money, onEntity }: { money: (value: number) => string; onEntity: (entity: AdEntity) => void }) {
  const t = useTranslations('Ads')
  const [saving, setSaving] = useState(false)

  async function change(entity: AdEntity, to: Change): Promise<boolean> {
    setSaving(true)
    try {
      const res = await fetch('/api/ads/entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: entity.id, level: entity.level, seen: 'on' in to ? entity.on : entity.budget, ...to }),
      })
      const body = await res.json().catch(() => ({}))
      if (body.entity) onEntity(body.entity)
      if (res.ok) {
        toast.success('on' in to ? t(to.on ? 'done.on' : 'done.off', { name: entity.name }) : t('done.budget', { name: entity.name, amount: money(to.budget) }))
        return true
      }
      const why =
        body.error === 'limit' ? t('refused.limit', { total: money(body.total), limit: money(body.limit) })
        : body.error === 'changed' ? t('refused.changed')
        : body.error === 'off' ? t('refused.off')
        : body.error === 'meta' && body.state === 'access' ? t('refused.access')
        : body.error === 'meta' && body.message ? t('refused.meta', { message: body.message })
        : t('refused.failed')
      toast.error(why)
      return false
    } catch {
      toast.error(t('refused.failed'))
      return false
    } finally {
      setSaving(false)
    }
  }
  return { saving, change }
}

type Changer = ReturnType<typeof useAdChange>

export function SwitchDialog({ entity, entities, money, saving, change, onClose }: Changer & {
  entity: AdEntity
  entities: AdEntity[]
  money: (value: number) => string
  onClose: () => void
}) {
  const t = useTranslations('Ads')
  const perDay = costPerDay(entity, entities)
  const parents = entities.filter((e) => (e.level === 'campaign' && e.id === entity.campaignId) || (e.level === 'adset' && e.id === entity.adsetId))
  const waits = parents.some((e) => e.id !== entity.id && !e.on)
  return (
    <AlertDialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(entity.on ? 'turnOff' : 'turnOn', { name: entity.name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {entity.on ? t('turnOffNote')
              : waits ? t('waitsForParent')
              : perDay ? t('turnOnNote', { day: money(perDay), month: money(perDay * DAYS_A_MONTH) })
              : t('turnOnUnknown')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={saving}
            onClick={async () => {
              await change(entity, { on: !entity.on })
              onClose()
            }}
          >
            {t(entity.on ? 'off' : 'on')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function BudgetDialog({ entity, symbol, money, saving, change, onClose }: Changer & {
  entity: AdEntity
  symbol: string
  money: (value: number) => string
  onClose: () => void
}) {
  const t = useTranslations('Ads')
  const [draft, setDraft] = useState(String(entity.budget ?? ''))
  const budget = Number(draft)
  const valid = budget > 0 && budget !== entity.budget

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (valid && (await change(entity, { budget }))) onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('budget')}</DialogTitle>
          <DialogDescription>{t('budgetNow', { name: entity.name, amount: money(entity.budget ?? 0) })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="block font-medium">{t('newBudget', { symbol })}</span>
            <Input
              autoFocus
              value={draft}
              inputMode="decimal"
              onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))}
              className="h-11 text-lg font-semibold"
            />
          </label>
          <p className="text-muted-foreground">{budget > 0 ? t('aMonth', { amount: money(budget * DAYS_A_MONTH) }) : t('budgetEmpty')}</p>
          <DialogFooter className="border-0 bg-transparent p-0">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={saving || !valid}>{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
