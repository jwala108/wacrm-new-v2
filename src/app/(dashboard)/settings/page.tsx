'use client';

import { Suspense, useEffect, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { useCan } from '@/hooks/use-can';
import { AccountPanel } from '@/components/settings/account-panel';
import { AdEventsPanel } from '@/components/settings/ad-events/ad-events-panel';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
import { MembersTab } from '@/components/settings/members-tab';
import { MetaPagesPanel } from '@/components/settings/meta-pages-panel';
import { SettingsOverview } from '@/components/settings/settings-overview';
import { SettingsRail } from '@/components/settings/settings-rail';
import { StagesAndTagsPanel } from '@/components/settings/stages-and-tags-panel';
import { WhatsAppPanel } from '@/components/settings/whatsapp-panel';
import {
  ACCOUNT_VIEWS,
  LEFT_SETTINGS,
  pickView,
  resolveSection,
  STAGE_VIEWS,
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
  const canEdit = useCan('edit-settings');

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
      <AccountPanel view={pickView(ACCOUNT_VIEWS.filter((v) => canEdit || v !== 'business'), view)} onPick={(v) => go('account', v)} />
    ),
    members: <MembersTab />,
    stages: (
      <StagesAndTagsPanel view={pickView(STAGE_VIEWS.filter((v) => canEdit || v !== 'fields'), view)} onPick={(v) => go('stages', v)} />
    ),
    whatsapp: <WhatsAppPanel />,
    'meta-pages': <MetaPagesPanel />,
    'ad-events': <AdEventsPanel />,
    api: <ApiKeysSettings />,
  };

  if (elsewhere) return null;
  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('pageTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('pageDesc')}</p>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <SettingsRail active={section} onSelect={(next) => go(next)} connections={canEdit} />
        <div className="min-w-0">{panel[section]}</div>
      </div>
    </div>
  );
}
