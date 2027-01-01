'use client';

import { Loader2 } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { AgencyContext } from '@/components/agency/agency-context';
import { useAgency } from '@/components/agency/use-agency';
import { PageTabs } from '@/components/layout/page-tabs';
import { useAuth } from '@/hooks/use-auth';

/**
 * The agency's own pages. Anyone else gets a "not found" page; the API
 * routes enforce the real check.
 */
export default function AgencyLayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations('Agency');
  const { user, profile } = useAuth();
  const access = useAgency(user?.id);
  const path = usePathname();

  if (!access || !profile) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  // The brand page also holds the domain, so one of the two is enough.
  const panel = access.agency?.panel ?? {};
  const gone = (page: 'usage' | 'ai' | 'calling' | 'team' | 'packages' | 'brand' | 'plan') =>
    page !== 'plan' && !!panel[page] && (page !== 'brand' || !!panel.domain);
  const pages = (['usage', 'ai', 'calling', 'team', 'packages', 'brand', 'plan'] as const).filter((page) => !gone(page));
  const shut = (['usage', 'ai', 'calling', 'team', 'packages', 'brand'] as const).some((page) => gone(page) && path === `/admin/${page}`);
  // Inside a client's CRM these pages belong to nobody on screen.
  if ((!access.agency && !access.isPlatformAdmin) || profile.visiting || shut) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <p className="text-5xl font-bold text-muted-foreground">404</p>
        <h1 className="mt-4 text-lg font-semibold text-foreground">{t('notFoundTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('notFoundBody')}</p>
      </div>
    );
  }
  const tabs = [
    ...(access.agency ? [{ href: '/admin', name: t('tabs.clients') }] : []),
    ...(access.agency && access.agency.role !== 'staff'
      ? pages.map((page) => ({ href: `/admin/${page}`, name: t(`tabs.${page}`) }))
      : []),
    ...(access.isPlatformAdmin ? [{ href: '/admin/agencies', name: t('tabs.agencies') }, { href: '/admin/ai-models', name: t('tabs.ai-models') }, { href: '/admin/models', name: t('tabs.models') }] : []),
  ];
  return (
    <AgencyContext.Provider value={access}>
      {tabs.length > 1 && <PageTabs label={access.agency?.name ?? t('tabs.agencies')} tabs={tabs} />}
      {children}
    </AgencyContext.Provider>
  );
}
