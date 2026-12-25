'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ImagePlus, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { pictureUrl } from '@/lib/landing/page'
import { uploadPicture } from '@/lib/landing/picture'

export function PicturePick({ kind, path, onChange }: { kind: 'logo' | 'photo'; path?: string; onChange: (path?: string) => void }) {
  const t = useTranslations('Ads.landing.picture')
  const { accountId } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function pick(file: File | undefined) {
    if (!file || !accountId) return
    setBusy(true)
    await uploadPicture(accountId, file, kind).then(onChange, () => toast.error(t('failed')))
    setBusy(false)
  }

  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-medium">{t(kind)}</p>
      <div className="flex items-center gap-3">
        {path && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pictureUrl(path)} alt="" className="h-16 max-w-40 rounded-lg border border-border bg-white object-contain" />
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}{t(path ? 'change' : 'add')}
        </Button>
        {path && <Button type="button" variant="ghost" onClick={() => onChange(undefined)}>{t('remove')}</Button>}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={t(kind)} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {kind === 'photo' && <p className="text-muted-foreground">{t('photoHint')}</p>}
    </div>
  )
}
