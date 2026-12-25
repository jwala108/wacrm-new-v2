'use client';

import { useTranslations } from 'next-intl';

import { QuickRepliesManager } from '@/components/settings/quick-replies-manager';

import { PanelFrame } from './shared';

/** Everyone who can write to customers may add these, not only admins. */
export function QuickRepliesPanel({ onBack }: { onBack: () => void }) {
  const t = useTranslations('Settings.quickReplies');
  return (
    <PanelFrame title={t('title')} description={t('description')} onBack={onBack} canEdit>
      <QuickRepliesManager />
    </PanelFrame>
  );
}
