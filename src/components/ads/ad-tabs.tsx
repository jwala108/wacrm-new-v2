'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { useShows, useView } from '@/hooks/use-view'
import { PageTabs } from '@/components/layout/page-tabs'
import { useAuth } from '@/hooks/use-auth'

export function AdTabs({ children }: { children?: ReactNode }) {
  const t = useTranslations('Ads')
  const { canEditSettings } = useAuth()
  const { features } = useView()
  const shows = useShows()
  return (
    <PageTabs
      label={t('title')}
      tabs={[
        ...(features.has('ads') ? [{ href: '/ads', name: t('title') }] : []),
        ...(shows('ads.reports') ? [{ href: '/ads/reports', name: t('reports') }] : []),
        ...(canEditSettings && shows('ads.audiences') ? [{ href: '/ads/audiences', name: t('audiences.title') }] : []),
        ...(canEditSettings && shows('ads.rules') ? [{ href: '/ads/rules', name: t('rules.title') }] : []),
        ...(canEditSettings && shows('ads.landing') ? [{ href: '/ads/landing-pages', name: t('landing.title') }] : []),
      ]}
    >
      {canEditSettings && shows('settings.events') ? (
        <Link href="/settings?tab=ad-events" className="px-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          {t('events')}
        </Link>
      ) : null}
      {children}
    </PageTabs>
  )
}
