'use client'

import { useEffect, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import type { StopReason } from '@/lib/whatsapp/health-watch'

const HELP: Partial<Record<StopReason, string>> = {
  payment: 'https://business.facebook.com/latest/whatsapp_manager/',
  blocked: 'https://business.facebook.com/latest/whatsapp_manager/',
  unreachable: 'https://metastatus.com/whatsapp-business-api',
}

interface Stopped {
  health_told: StopReason | null
  health_told_at: string
  health_detail: string | null
}

/** Why WhatsApp stopped and what to do, for as long as it is so. */
export function WhatsAppStopped() {
  const t = useTranslations('Notifications')
  const format = useFormatter()
  const { accountId } = useAuth()
  const [stopped, setStopped] = useState<Stopped | null>(null)

  useEffect(() => {
    if (!accountId) return
    let gone = false
    void createClient()
      .from('whatsapp_config')
      .select('health_told, health_told_at, health_detail')
      .eq('account_id', accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (!gone) setStopped(data as Stopped | null)
      })
    return () => {
      gone = true
    }
  }, [accountId])

  const reason = stopped?.health_told
  if (!reason) return null
  return (
    <div role="alert" className="my-4 flex gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1.5">
        <p className="font-semibold text-foreground">{t('whatsappStoppedTitle')}</p>
        <p className="text-foreground">{t(`whatsappAlert.${reason}`)}</p>
        {stopped.health_detail && (
          <p className="break-words text-muted-foreground">{t('whatsappMetaSays', { text: stopped.health_detail })}</p>
        )}
        <p className="text-muted-foreground">
          {t('whatsappToldAt', { when: format.dateTime(new Date(stopped.health_told_at), { dateStyle: 'medium', timeStyle: 'short' }) })}
        </p>
        {HELP[reason] && (
          <a href={HELP[reason]} target="_blank" rel="noreferrer" className="inline-block font-medium text-primary underline underline-offset-4">
            {t(reason === 'unreachable' ? 'whatsappMetaStatus' : 'whatsappManager')}
          </a>
        )}
      </div>
    </div>
  )
}
