'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { MarketingRoute } from './marketing-route'
import { QrCodes } from './qr-codes'
import { SettingsPanelHead } from './settings-panel-head'
import { SettingsTabs } from './settings-tabs'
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
      <SettingsTabs label="WhatsApp" value={view} onPick={setView} tabs={views.map((value) => ({ value, label: t(`views.${value}`) }))} />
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
