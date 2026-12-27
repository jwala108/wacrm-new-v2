'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bot } from 'lucide-react';

import { AiPlayground } from '@/components/agents/ai-playground';
import { AiUsage } from '@/components/agents/ai-usage';
import { AgentSetup, SETUP_PARTS, SETUP_VIEWS, type SetupView } from '@/components/agents/setup/agent-setup';
import { PanelFrame } from '@/components/agents/setup/shared';
import { ClosedNotice } from '@/components/layout/page-gate';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';

export default function AgentsPage() {
  return (
    <Suspense fallback={null}>
      <AgentsScreen />
    </Suspense>
  );
}

/** `?tab=setup&section=…`, `?tab=test` or `?tab=usage`; without any, the overview. */
function AgentsScreen() {
  const t = useTranslations('Agents');
  const { canEditSettings, profileLoading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab');
  const { closed } = useView();
  const section = SETUP_VIEWS.find((v) => v === params.get('section')) ?? 'home';
  const part = tab === 'test' ? 'ai.test' : tab === 'usage' ? 'ai.usage' : SETUP_PARTS[section];
  const why = part && closed.get(part);
  // Test chat and Usage keep the section, so "back" returns to it.
  const go = (next: string, view: SetupView = section) =>
    router.push(`/agents?${new URLSearchParams({ tab: next, ...(view !== 'home' && { section: view }) })}`, { scroll: false });
  const setup = () => go('setup');
  const inside = tab === 'test' || tab === 'usage' || section !== 'home';

  if (why) return <ClosedNotice why={why} />;
  return (
    <div className="max-w-5xl">
      {inside ? null : (
        <div className="mb-6">
          <h1 className="text-foreground flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Bot className="text-primary h-6 w-6" />
            {t('title')}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('description')}</p>
        </div>
      )}

      {tab === 'test' ? (
        <PanelFrame title={t('playground.title')} description={t('testText')} onBack={setup} canEdit>
          <AiPlayground onGoToSetup={() => go('setup', 'home')} />
        </PanelFrame>
      ) : null}
      {tab === 'usage' && !profileLoading ? (
        <PanelFrame title={t('usage.title')} description={t('usage.description')} onBack={setup} canEdit={canEditSettings}>
          {canEditSettings ? <AiUsage /> : null}
        </PanelFrame>
      ) : null}
      {/* Stays there, so text that is not saved yet survives a look at the test chat. */}
      <div hidden={tab === 'test' || tab === 'usage'}>
        <AgentSetup
          view={section}
          onView={(view) => go('setup', view)}
          onTest={closed.has('ai.test') ? undefined : () => go('test')}
          onUsage={canEditSettings && !closed.has('ai.usage') ? () => go('usage') : undefined}
        />
      </div>
    </div>
  );
}
