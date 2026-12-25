'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

interface Qr { id: string; name: string; message: string; link: string; image: string; leads: number }

const picture = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/** As a PNG big enough for a poster: shops and phones do not take SVG. */
async function download(code: Qr) {
  const img = new Image()
  img.src = picture(code.image)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1200
  const ink = canvas.getContext('2d')!
  ink.fillStyle = '#fff'
  ink.fillRect(0, 0, 1200, 1200)
  ink.drawImage(img, 0, 0, 1200, 1200)
  const a = document.createElement('a')
  a.href = canvas.toDataURL('image/png')
  a.download = `${code.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'qr-code'}.png`
  a.click()
}

export function QrCodes({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('Settings.whatsapp.qr')
  const [codes, setCodes] = useState<Qr[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const [removing, setRemoving] = useState<Qr | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void fetch('/api/whatsapp/qr')
      .then(async (response) => {
        const answer = await response.json()
        if (response.ok) setCodes(answer.codes)
        else setProblem(t(answer.error === 'not_connected' ? 'notConnected' : 'loadFailed'))
      })
      .catch(() => setProblem(t('loadFailed')))
  }, [t])

  async function make(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    const response = await fetch('/api/whatsapp/qr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: form.get('name'), message: form.get('message') }),
    }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) ?? {}
    setBusy(false)
    if (!response?.ok) {
      return void toast.error(t(answer.error === 'same_message' ? 'sameMessage' : 'makeFailed'), { description: answer.message ?? undefined })
    }
    setCodes([answer.code, ...(codes ?? [])])
    setMaking(false)
  }

  async function remove(code: Qr) {
    setBusy(true)
    const response = await fetch(`/api/whatsapp/qr?id=${code.id}`, { method: 'DELETE' }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) ?? {}
    setBusy(false)
    if (!response?.ok) return void toast.error(t('removeFailed'), { description: answer.message ?? undefined })
    setCodes((codes ?? []).filter((c) => c.id !== code.id))
    setRemoving(null)
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link)
      toast.success(t('copied'))
    } catch {
      toast.error(link)
    }
  }

  if (problem) return <p role="alert" className="py-8 text-sm text-muted-foreground">{problem}</p>
  if (!codes) return <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[62ch] text-sm text-muted-foreground">{t('intro')}</p>
        {canEdit && <Button size="lg" onClick={() => setMaking(true)}>{t('new')}</Button>}
      </div>

      {codes.length === 0 ? (
        <p className="border-t border-border py-10 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {codes.map((code) => (
            <li key={code.id} data-testid="qr-code" className="flex flex-wrap items-center gap-x-5 gap-y-3 py-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data address */}
              <img src={picture(code.image)} alt={t('codeOf', { name: code.name })} className="size-16 shrink-0 rounded bg-white" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-medium break-words">{code.name}</p>
                <p className="text-sm break-words text-muted-foreground">{code.message}</p>
              </div>
              <p className="shrink-0 text-sm text-muted-foreground">
                <span className="text-base font-semibold text-foreground tabular-nums">{code.leads}</span> {t('leads', { count: code.leads })}
              </p>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="ghost" onClick={() => void copy(code.link)}>{t('copyLink')}</Button>
                <Button variant="ghost" onClick={() => void download(code).catch(() => toast.error(t('downloadFailed')))}>{t('download')}</Button>
                {canEdit && (
                  <Button variant="ghost" size="icon" aria-label={t('remove', { name: code.name })} onClick={() => setRemoving(code)}>
                    <Trash2 className="text-muted-foreground" />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={making} onOpenChange={setMaking}>
        <DialogContent className="gap-5 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('newTitle')}</DialogTitle>
            <DialogDescription>{t('newText')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={make} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="block text-sm font-medium">{t('name')}</span>
              <Input name="name" required maxLength={60} placeholder={t('nameHint')} className="h-10" />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-sm font-medium">{t('message')}</span>
              <Input name="message" required maxLength={140} placeholder={t('messageHint')} className="h-10" />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMaking(false)}>{t('cancel')}</Button>
              <Button type="submit" disabled={busy}>{busy ? t('making') : t('make')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('removeTitle', { name: removing?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('removeText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => removing && void remove(removing)}>{t('removeYes')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
