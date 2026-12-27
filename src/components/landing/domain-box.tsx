'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Box, Pill } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/** An own address, for landing pages or for the whole CRM. */
export function DomainBox({ saved, onSaved, url = '/api/landing-domain', text, placeholder = 'offers.example.com' }: {
  saved: { domain: string; is_ok: boolean } | null
  onSaved: () => Promise<void>
  /** Where it is saved. */
  url?: string
  text?: string
  placeholder?: string
}) {
  const t = useTranslations('Ads.landing.domain')
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const domain = typed ?? saved?.domain ?? ''

  async function save(value: string) {
    setBusy(true)
    const answer = await fetch(url, { method: 'PUT', body: JSON.stringify({ domain: value }) }).catch(() => null)
    const body = (await answer?.json().catch(() => null)) as { error?: string; is_ok?: boolean } | null
    if (!answer?.ok) toast.error(t(body?.error === 'bad_domain' || body?.error === 'taken' ? body.error : 'failed'))
    else {
      setTyped(null)
      await onSaved()
      if (value) toast[body?.is_ok ? 'success' : 'warning'](t(body?.is_ok ? 'ok' : 'notYet'))
    }
    setBusy(false)
  }

  return (
    <Box
      title={t('title')} text={text ?? t('text')} className="mt-8"
      aside={saved && <Pill tone={saved.is_ok ? 'good' : 'todo'}>{t(saved.is_ok ? 'connected' : 'waiting')}</Pill>}
    >
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void save(domain.trim()) }}>
        <Input aria-label={t('title')} className="max-w-sm flex-1 basis-60" value={domain} required placeholder={placeholder} autoCapitalize="none" onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{t(saved && domain === saved.domain ? 'check' : 'save')}</Button>
        {saved && <Button type="button" variant="ghost" disabled={busy} onClick={() => void save('')}>{t('remove')}</Button>}
      </form>
      {saved && !saved.is_ok && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('step1', { domain: saved.domain })}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      )}
    </Box>
  )
}
