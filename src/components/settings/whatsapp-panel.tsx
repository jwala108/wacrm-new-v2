'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { MarketingRoute } from './marketing-route'
import { QrCodes } from './qr-codes'
import { SettingsPanelHead } from './settings-panel-head'
import { WhatsAppConfig } from './whatsapp-config'
import { WhatsAppProfile } from './whatsapp-profile'
import { WhatsAppStopped } from './whatsapp-stopped'

type View = 'connection' | 'profile' | 'qr'

export function WhatsAppPanel() {
  const t = useTranslations('Settings.whatsapp')
  const { canEditSettings } = useAuth()
  const [view, setView] = useState<View>('connection')
  const views: View[] = canEditSettings ? ['connection', 'profile', 'qr'] : ['connection', 'qr']

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title="WhatsApp" className="mb-1" />
      <WhatsAppStopped />
      <div role="tablist" aria-label="WhatsApp" className="mb-6 flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none]">
        {views.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={v === view}
            onClick={() => setView(v)}
            className={cn(
              '-mb-px border-b-2 py-2.5 text-sm font-medium whitespace-nowrap',
              v === view ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`views.${v}`)}
          </button>
        ))}
      </div>
      {view === 'connection' && (
        <div className="space-y-6">
          <WhatsAppConfig />
          {canEditSettings && <MarketingRoute />}
        </div>
      )}
      {view === 'profile' && <WhatsAppProfile />}
      {view === 'qr' && <QrCodes canEdit={canEditSettings} />}
    </section>
  )
}
