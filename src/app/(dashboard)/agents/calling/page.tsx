'use client';

import { Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { PanelFrame } from '@/components/agents/setup/shared';
import { ClientCalling } from '@/components/calling/client-calling';
import { useAuth } from '@/hooks/use-auth';

/** AI calling of this client. Owner and admins only, like the API. */
export default function CallingPage() {
  const t = useTranslations('Calling');
  const router = useRouter();
  const { canEditSettings, profileLoading } = useAuth();
  return (
    <div className="max-w-5xl">
      <PanelFrame title={t('title')} description={t('text')} onBack={() => router.push('/agents')} canEdit={profileLoading || canEditSettings}>
        {canEditSettings ? <Suspense fallback={null}><ClientCalling /></Suspense> : null}
      </PanelFrame>
    </div>
  );
}
