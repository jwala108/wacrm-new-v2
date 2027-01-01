'use client';

import { Suspense, useEffect, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ClosedNotice } from '@/components/layout/page-gate';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';
import { settingsClosed } from '@/lib/features/view';
import { AccountPanel, useAccountViews } from '@/components/settings/account-panel';
import { AdEventsPanel } from '@/components/settings/ad-events/ad-events-panel';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
import { BillingPanel } from '@/components/settings/billing/billing-panel';
import { MembersTab } from '@/components/settings/members-tab';
import { MetaPagesPanel } from '@/components/settings/meta-pages-panel';
import { SettingsOverview } from '@/components/settings/settings-overview';
import { SettingsRail } from '@/components/settings/settings-rail';
import { StagesAndTagsPanel, useStageViews } from '@/components/settings/stages-and-tags-panel';
import { WhatsAppPanel } from '@/components/settings/whatsapp-panel';
import {
  AD_EVENT_VIEWS,
  BILLING_VIEWS,
  LEFT_SETTINGS,
  pickView,
  resolveSection,
  type SettingsSection,
} from '@/components/settings/settings-sections';

// `useSearchParams` needs a Suspense boundary, or the production build
// ships this page without its click handlers.
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const t = useTranslations('Settings');
  // Not useCan: it says no while the profile is read again, which would close the Business page.
  const { canEditSettings: canEdit, accountRole } = useAuth();

  const { closed } = useView();
  const accountViews = useAccountViews();
  const stageViews = useStageViews();

  // The address is the only record of what is open.
  const tab = params.get('tab');
  const elsewhere = tab ? LEFT_SETTINGS[tab] : undefined;
  const { section, view: meant } = resolveSection(tab);
  const view = params.get('view') ?? meant;

  useEffect(() => {
    if (elsewhere) router.replace(elsewhere);
  }, [elsewhere, router]);

  const go = (next: SettingsSection, part?: string) =>
    router.replace(`/settings?tab=${next}${part ? `&view=${part}` : ''}`, { scroll: false });

  const panel: Record<SettingsSection, ReactNode> = {
    overview: <SettingsOverview onSelect={go} />,
    account: (
      <AccountPanel view={pickView(accountViews, view)} onPick={(v) => go('account', v)} />
    ),
    members: <MembersTab />,
    stages: (
      <StagesAndTagsPanel view={pickView(stageViews, view)} onPick={(v) => go('stages', v)} />
    ),
    billing: canEdit
      ? <BillingPanel view={pickView(BILLING_VIEWS, view)} onPick={(v) => go('billing', v)} />
      : <ClosedNotice why="owner" />,
    whatsapp: <WhatsAppPanel />,
    'meta-pages': <MetaPagesPanel />,
    'ad-events': (
      <AdEventsPanel view={pickView(AD_EVENT_VIEWS.filter((v) => canEdit || v !== 'connect'), view)} onPick={(v) => go('ad-events', v)} />
    ),
    api: <ApiKeysSettings />,
  };

  const why = settingsClosed(closed, section);
  if (elsewhere) return null;
  return (
    <div>
      <h1 className="max-lg:hidden text-2xl font-bold tracking-tight text-foreground">{t('pageTitle')}</h1>
      <div className="grid gap-6 lg:mt-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <SettingsRail active={section} onSelect={(next) => go(next)} connections={canEdit} open={(s) => !settingsClosed(closed, s)} />
        <div className="min-w-0">{accountRole ? (why ? <ClosedNotice why={why} /> : panel[section]) : <Loader2 className="size-5 animate-spin text-muted-foreground" />}</div>
      </div>
    </div>
  );
}
