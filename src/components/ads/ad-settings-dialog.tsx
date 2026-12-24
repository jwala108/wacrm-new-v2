'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { AdSettings } from '@/lib/ads/control'

/** May the ads be changed from here, and how much they may spend a day. */
export function AdSettingsDialog({ settings, symbol, total, onSaved, onClose }: {
  settings: AdSettings
  symbol: string
  /** What the running ads may spend a day now. */
  total: string
  onSaved: (settings: AdSettings) => void
  onClose: () => void
}) {
  const t = useTranslations('Ads')
  const [allowed, setAllowed] = useState(settings.can_change)
  const [limit, setLimit] = useState(String(settings.daily_limit))
  const [saving, setSaving] = useState(false)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const saved = await putAdSettings({ can_change: allowed, daily_limit: Number(limit) })
    setSaving(false)
    if (!saved) return void toast.error(t('settings.failed'))
    onSaved(saved)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('settings.title')}</DialogTitle>
          <DialogDescription>{t('settings.note')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block font-medium">{t('settings.allow')}</span>
              <span className="block text-[13px] text-muted-foreground">{t('settings.allowNote')}</span>
            </span>
            <Switch checked={allowed} onCheckedChange={setAllowed} aria-label={t('settings.allow')} />
          </label>
          <label className="block space-y-1.5">
            <span className="block font-medium">{t('settings.limit', { symbol })}</span>
            <Input value={limit} inputMode="numeric" required onChange={(e) => setLimit(e.target.value.replace(/\D/g, '').slice(0, 9))} />
            <span className="block text-[13px] text-muted-foreground">{t('settings.limitNote', { total })}</span>
          </label>
          <DialogFooter className="border-0 bg-transparent p-0">
            <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={saving || !(Number(limit) > 0)}>{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Null when it could not be saved. */
export async function putAdSettings(values: Partial<AdSettings>): Promise<AdSettings | null> {
  try {
    const res = await fetch('/api/ads/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
    })
    return res.ok ? (await res.json()).settings : null
  } catch {
    return null
  }
}
