'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { PageTabs } from '@/components/layout/page-tabs'

/** Everything that sends to many people sits under Campaigns. */
export function CampaignTabs({ children }: { children?: ReactNode }) {
  const t = useTranslations('Campaigns')
  return (
    <PageTabs
      label={t('title')}
      tabs={[
        { href: '/broadcasts', name: t('broadcasts') },
        { href: '/drip-campaigns', name: t('drip') },
        { href: '/broadcasts/templates', name: t('templates') },
      ]}
    >
      {children}
    </PageTabs>
  )
}
