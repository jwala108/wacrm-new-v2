'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { useShows } from '@/hooks/use-view'
import { PageTabs } from '@/components/layout/page-tabs'

/** Everything that sends to many people sits under Campaigns. */
export function CampaignTabs({ children }: { children?: ReactNode }) {
  const t = useTranslations('Campaigns')
  const shows = useShows()
  return (
    <PageTabs
      label={t('title')}
      tabs={[
        ...(shows('campaigns.broadcasts') ? [{ href: '/broadcasts', name: t('broadcasts') }] : []),
        ...(shows('campaigns.drip') ? [{ href: '/drip-campaigns', name: t('drip') }] : []),
        ...(shows('campaigns.templates') ? [{ href: '/broadcasts/templates', name: t('templates') }] : []),
      ]}
    >
      {children}
    </PageTabs>
  )
}
