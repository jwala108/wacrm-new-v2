'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { canSendMessages } from '@/lib/auth/roles';
import type { AdEvent } from '@/lib/capi/ad-events';
import { createClient } from '@/lib/supabase/client';
import type { LeadStage } from '@/types';
import { SettingsPanelHead } from '../settings-panel-head';
import { AD_EVENT_VIEWS, type AdEventView } from '../settings-sections';
import { SettingsTabs } from '../settings-tabs';
import { ConnectionsTab } from './connections-tab';
import { EventListTab } from './event-list-tab';
import { EventsTab } from './events-tab';
import { StagesTab } from './stages-tab';

/** Settings > Ad events: what Meta and Google hear about their leads. */
export function AdEventsPanel({ view: tab, onPick: setTab }: { view: AdEventView; onPick: (view: AdEventView) => void }) {
  const t = useTranslations('AdEvents');
  const { accountRole, canEditSettings } = useAuth();
  const [data, setData] = useState<{ stages: LeadStage[]; events: AdEvent[] } | null>(null);

  const load = useCallback(async () => {
    const db = createClient();
    const [stages, events] = await Promise.all([
      db.from('lead_stages').select('*').order('position'),
      // Meta before Google, its own names before the account's.
      db.from('ad_events').select('id, platform, name, label, is_on, is_default')
        .order('platform', { ascending: false }).order('is_default', { ascending: false })
        .order('is_on', { ascending: false }).order('created_at').order('name'),
    ]);
    if (stages.error || events.error) toast.error(t('events.loadFailed'));
    setData({ stages: (stages.data as LeadStage[] | null) ?? [], events: (events.data as AdEvent[] | null) ?? [] });
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="animate-in fade-in-50 space-y-4 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <SettingsTabs
        label={t('title')}
        value={tab}
        onPick={setTab}
        tabs={AD_EVENT_VIEWS.filter((v) => canEditSettings || v !== 'connect').map((value) => ({ value, label: t(`tabs.${value}`) }))}
      />
      {tab === 'events' ? <EventsTab canRetry={accountRole ? canSendMessages(accountRole) : false} />
        : tab === 'connect' ? <ConnectionsTab stages={data?.stages ?? []} />
        : !data ? <Loader2 className="size-5 animate-spin text-muted-foreground" />
        : tab === 'stages' ? <StagesTab {...data} canEdit={canEditSettings} reload={load} onEditList={() => setTab('list')} />
        : <EventListTab {...data} canEdit={canEditSettings} reload={load} />}
    </section>
  );
}
