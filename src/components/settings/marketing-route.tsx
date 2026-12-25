'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'

/** Marketing messages by Meta's own route for them. Meta checks the accepted terms. */
export function MarketingRoute() {
  const t = useTranslations('Settings.whatsapp.marketing')
  const { accountId } = useAuth()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [terms, setTerms] = useState(false)

  useEffect(() => {
    if (!accountId) return
    void createClient()
      .from('whatsapp_config').select('marketing_route').eq('account_id', accountId).maybeSingle()
      .then(({ data }) => setOn(data ? data.marketing_route : null))
  }, [accountId])

  async function change(next: boolean) {
    setBusy(true)
    const response = await fetch('/api/whatsapp/marketing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: next }),
    }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) ?? {}
    setBusy(false)
    setTerms(answer.error === 'terms')
    if (response?.ok) setOn(next)
    else if (answer.error !== 'terms') toast.error(t('failed'), { description: answer.message ?? undefined })
  }

  if (on === null) return null
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <label className="flex items-center justify-between gap-6">
        <span>
          <span className="block font-medium">{t('title')}</span>
          <span className="block max-w-[62ch] text-sm text-muted-foreground">{t('note')}</span>
        </span>
        <Switch checked={on} disabled={busy} onCheckedChange={(next) => void change(next)} aria-label={t('title')} />
      </label>
      {terms && (
        <p role="alert" className="mt-3 max-w-[70ch] text-sm text-amber-700 dark:text-amber-400">
          {t('terms')}{' '}
          <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener noreferrer" className="font-medium underline">
            {t('openMeta')}
          </a>
        </p>
      )}
    </div>
  )
}
