'use client';

import { useTranslations } from 'next-intl';

import { useShows } from '@/hooks/use-view';
import { useAuth } from '@/hooks/use-auth';
import { AppearancePanel } from './appearance-panel';
import { BrowserNotificationsCard } from './browser-notifications-card';
import { BusinessPanel } from './business-panel';
import { CustomisePanel } from './customise-panel';
import { ProfileForm } from './profile-form';
import { PushNotificationsCard } from './push-notifications-card';
import { SecurityPanel } from './security-panel';
import { SettingsPanelHead } from './settings-panel-head';
import { ACCOUNT_VIEWS, type AccountView } from './settings-sections';
import { SettingsTabs } from './settings-tabs';

/** The parts of My account that this person has. */
export function useAccountViews(): AccountView[] {
  const { canEditSettings: canEdit, profile } = useAuth();
  const shows = useShows();
  // These belong to the login, so inside a client they would change the agency person's own.
  const ofTheLogin: readonly AccountView[] = profile?.visiting ? ['notifications', 'security', 'appearance'] : [];
  return ACCOUNT_VIEWS.filter((v) => !ofTheLogin.includes(v)).filter((v) =>
    v === 'business' ? canEdit && shows('settings.business')
    : v === 'customise' ? canEdit
    : v !== 'appearance' || shows('settings.appearance'));
}

/** Settings > My account. The Business part is for the owner and admins. */
export function AccountPanel({ view, onPick }: { view: AccountView; onPick: (view: AccountView) => void }) {
  const t = useTranslations('Settings');
  const views = useAccountViews();
  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('sections.account')} className="mb-1" />
      <SettingsTabs
        label={t('sections.account')}
        value={view}
        onPick={onPick}
        tabs={views.map((value) => ({ value, label: t(`views.${value}`) }))}
      />
      {view === 'profile' ? <ProfileForm /> : null}
      {view === 'notifications' ? (
        <div className="max-w-2xl space-y-6">
          <BrowserNotificationsCard />
          <PushNotificationsCard />
        </div>
      ) : null}
      {view === 'security' ? <SecurityPanel /> : null}
      {view === 'appearance' ? <AppearancePanel /> : null}
      {view === 'business' ? <BusinessPanel /> : null}
      {view === 'customise' ? <CustomisePanel /> : null}
    </section>
  );
}
