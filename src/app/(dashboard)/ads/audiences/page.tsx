'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { CircleCheck, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import type { AudiencesNow } from '@/app/api/ads/audiences/route'
import { AdTabs } from '@/components/ads/ad-tabs'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import type { Audience } from '@/lib/ads/audiences'

/** Meta looks for similar people from this many; the server checks it too. */
const SIMILAR_FROM = 100

export default function AudiencesPage() {
  const t = useTranslations('Ads.audiences')
  const format = useFormatter()
  const { canEditSettings, accountRole } = useAuth()
  const [now, setNow] = useState<AudiencesNow | 'failed' | null>(null)
  const [making, setMaking] = useState(false)
  const [removing, setRemoving] = useState<Audience | null>(null)
  const [busy, setBusy] = useState(false)
  const [terms, setTerms] = useState(false)

  const load = useCallback(
    () => fetch('/api/ads/audiences').then((r) => (r.ok ? r.json() : 'failed')).catch(() => 'failed').then(setNow),
    [],
  )
  useEffect(() => {
    if (canEditSettings) void load()
  }, [canEditSettings, load])

  async function act(method: 'POST' | 'DELETE', body: unknown, query = '') {
    setBusy(true)
    const response = await fetch(`/api/ads/audiences${query}`, {
      method,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) ?? {}
    if (response?.ok) await load()
    setBusy(false)
    setTerms(answer.error === 'terms')
    if (!response?.ok && answer.error !== 'terms') toast.error(t('failed'), { description: answer.message ?? undefined })
    return Boolean(response?.ok)
  }

  if (accountRole && !canEditSettings) {
    return <div><AdTabs /><p className="py-16 text-center text-sm text-muted-foreground">{t('adminsOnly')}</p></div>
  }
  const ready = now && now !== 'failed' && now.state === 'ok' ? now : null
  const last = ready?.audiences.map((a) => a.sent_at).filter((at) => at !== null).sort().at(-1)
  const stageNames = (audience: Audience) => ready?.stages.filter((s) => audience.stage_ids.includes(s.id)).map((s) => s.name).join(', ')

  return (
    <div>
      <AdTabs />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-sm text-muted-foreground">{t('intro')}</p>
        {ready ? <Button size="lg" onClick={() => setMaking(true)}>{t('new')}</Button> : null}
      </div>
      {terms ? (
        <p role="alert" className="mb-6 text-sm text-[#8a5a00] dark:text-status-warning">
          {t('terms')}{' '}
          <a className="font-medium underline" target="_blank" rel="noopener noreferrer" href={`https://business.facebook.com/ads/manage/customaudiences/tos/?act=${ready?.adAccount ?? ''}`}>{t('openTerms')}</a>
        </p>
      ) : null}

      {now === null ? (
        <Skeleton className="h-56" />
      ) : !ready ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          <p role="alert">{t('noAccount')}</p>
          <Button className="mt-4" variant="outline" nativeButton={false} render={<Link href="/ads" />}>{t('openAds')}</Button>
        </div>
      ) : ready.audiences.length === 0 ? (
        <p className="border-t border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <ul className="divide-y divide-border border-y border-border">
            {ready.audiences.map((a) => (
              <li key={a.id} data-testid="audience" className="flex flex-wrap items-center gap-x-8 gap-y-3 py-5">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium break-words">{a.name}</p>
                  <p className="text-sm break-words text-muted-foreground">{t('stages', { names: stageNames(a) || t('noStage') })}</p>
                  {a.error ? <p className="text-sm text-[#b42828] dark:text-status-critical">{t('sendFailed', { why: a.error })}</p> : null}
                </div>
                <p className="w-32 text-sm text-muted-foreground">
                  <span className="text-xl font-semibold text-foreground tabular-nums">{format.number(a.people)}</span> {t('people', { count: a.people })}
                </p>
                <div className="w-60 text-sm">
                  {a.similar_id ? (
                    <p className="flex items-center gap-1.5 text-muted-foreground"><CircleCheck aria-hidden className="size-4 text-status-good" />{t('similarReady')}</p>
                  ) : a.people >= SIMILAR_FROM ? (
                    <Button variant="outline" disabled={busy} onClick={() => void act('POST', { similar: a.id })}>{t('similar')}</Button>
                  ) : (
                    <>
                      <p className="mb-1.5 text-[13px] text-muted-foreground">{t('similarNeeds', { count: SIMILAR_FROM - a.people })}</p>
                      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${a.people}%` }} /></div>
                    </>
                  )}
                </div>
                <Button variant="ghost" size="icon" disabled={busy} aria-label={t('remove', { name: a.name })} onClick={() => setRemoving(a)}>
                  <Trash2 className="text-muted-foreground" />
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13px] text-muted-foreground">
            {last ? t('sent', { at: new Date(last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }) : null} {t('never')}
          </p>
        </>
      )}

      {making && ready ? <NewList stages={ready.stages} busy={busy} onMake={async (list) => { await act('POST', list); setMaking(false) }} onClose={() => setMaking(false)} /> : null}
      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('removeTitle', { name: removing?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('removeText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="destructive" disabled={busy} onClick={async () => { await act('DELETE', null, `?id=${removing!.id}`); setRemoving(null) }}>{t('removeYes')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function NewList({ stages, busy, onMake, onClose }: {
  stages: AudiencesNow['stages']
  busy: boolean
  onMake: (list: { name: string; stage_ids: string[] }) => void
  onClose: () => void
}) {
  const t = useTranslations('Ads.audiences')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('new')}</DialogTitle>
          <DialogDescription>{t('newText')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); onMake({ name: name.trim(), stage_ids: picked }) }}>
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium">{t('name')}</span>
            <Input value={name} required maxLength={60} placeholder={t('nameHint')} className="h-10" onChange={(e) => setName(e.target.value)} />
          </label>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t('whichStages')}</legend>
            <ul className="max-h-56 overflow-y-auto">
              {stages.map((s) => (
                <li key={s.id}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                    <Checkbox checked={picked.includes(s.id)} onCheckedChange={(on) => setPicked(on ? [...picked, s.id] : picked.filter((id) => id !== s.id))} />
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span className="text-muted-foreground tabular-nums">{s.people}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <p className="text-[13px] text-muted-foreground">{t('scrambled')}</p>
          <DialogFooter className="border-0 bg-transparent p-0">
            <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy || !name.trim() || !picked.length}>{busy ? t('making') : t('make')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
