'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { SettingsTabs } from '@/components/settings/settings-tabs';
import { Button } from '@/components/ui/button';
import { useCan } from '@/hooks/use-can';
import { useView } from '@/hooks/use-view';
import type { StoreState } from '@/lib/store/state';
import { DocumentsDue } from './documents';
import { OrderDialog } from './order-dialog';
import { OrderForm } from './order-form';
import { Orders } from './orders';
import { STORE } from './parts';
import { Payments } from './payments';
import { PriceList } from './price-list';
import { StoreSettingsForm } from './settings';
import { Start } from './start';

const TABS = ['orders', 'list', 'documents', 'payments', 'settings'] as const;
type Tab = (typeof TABS)[number];

export function Store() {
  const t = useTranslations('Store');
  const router = useRouter();
  const params = useSearchParams();
  const { features } = useView();
  const manages = useCan('edit-settings');
  const canEdit = useCan('send-messages');
  const { data, failed, load } = useLoad<StoreState>(STORE);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const open = params.get('order');

  if (!data) return <Waiting failed={failed} onRetry={load} />;
  if (!data.settings) return <Start canStart={manages} onStarted={load} />;
  const shop = { settings: data.settings, steps: data.steps };
  const tabs = TABS.filter((x) =>
    x === 'documents' ? shop.settings.documents_on && features.has('store_documents')
      : x === 'payments' ? features.has('store')
        : x === 'settings' ? manages : true);
  const tab: Tab = tabs.find((x) => x === params.get('tab')) ?? 'orders';
  const go = (next: Record<string, string | null>) => {
    const query = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value);
      else query.delete(key);
    }
    router.replace(`/store?${query}`, { scroll: false });
  };
  const show = (id: string) => go({ order: id });
  const changed = () => setVersion((v) => v + 1);

  return (
    <div className="space-y-6">
      <PageHead title={t('title')}>
        {canEdit ? <Button size="lg" onClick={() => setAdding(true)}><Plus />{t('newOrder')}</Button> : null}
      </PageHead>
      <SettingsTabs label={t('title')} value={tab} onPick={(next: Tab) => go({ tab: next === 'orders' ? null : next, q: null })} tabs={tabs.map((value) => ({ value, label: t(`tabs.${value}`) }))} />
      {tab === 'orders' ? <Orders shop={shop} version={version} onOpen={show} onAdd={canEdit ? () => setAdding(true) : undefined} onList={() => go({ tab: 'list' })} />
        : tab === 'list' ? <PriceList shop={shop} manages={manages} canEdit={canEdit} />
          : tab === 'documents' ? <DocumentsDue version={version} onOpen={show} />
            : tab === 'payments' ? <Payments version={version} settings={shop.settings} onOpen={show} onSettings={manages ? () => go({ tab: 'settings' }) : undefined} />
              : <StoreSettingsForm state={data} onSaved={load} />}
      {adding ? <OrderForm shop={shop} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); changed(); show(id); }} /> : null}
      {open ? <OrderDialog key={open} id={open} shop={shop} onClose={() => go({ order: null })} onChanged={changed} /> : null}
    </div>
  );
}
