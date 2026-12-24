'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { PageTabs } from '@/components/layout/page-tabs'
import { useAuth } from '@/hooks/use-auth'

export function AdTabs({ children }: { children?: ReactNode }) {
  const t = useTranslations('Ads')
  const { canEditSettings } = useAuth()
  return (
    <PageTabs label={t('title')} tabs={[{ href: '/ads', name: t('title') }, { href: '/ads/reports', name: t('reports') }]}>
      {canEditSettings ? (
        <Link href="/settings?tab=conversions" className="px-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          {t('events')}
        </Link>
      ) : null}
      {children}
    </PageTabs>
  )
}
