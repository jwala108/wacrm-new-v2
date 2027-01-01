'use client';

import { Suspense, useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bot } from 'lucide-react';

import { AiPlayground } from '@/components/agents/ai-playground';
import { AiUsage } from '@/components/agents/ai-usage';
import { AgentSetup, SETUP_PARTS, SETUP_VIEWS, type SetupView } from '@/components/agents/setup/agent-setup';
import { PanelFrame } from '@/components/agents/setup/shared';
import { Exam } from '@/components/exam/exam';
import { Lab } from '@/components/lab/lab';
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

/** `?tab=setup&section=…`, `?tab=exam`, `?tab=lab`, `?tab=test` or `?tab=usage`; without any, the overview. */
function AgentsScreen() {
  const t = useTranslations('Agents');
  const tExam = useTranslations('Exam');
  const tLab = useTranslations('Lab');
  const { canEditSettings, profileLoading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab');
  const { closed } = useView();
  const section = SETUP_VIEWS.find((v) => v === params.get('section')) ?? 'home';
  const part = tab === 'exam' ? 'ai.exam' : tab === 'lab' ? 'ai.lab' : tab === 'test' ? 'ai.test' : tab === 'usage' ? 'ai.usage' : SETUP_PARTS[section];
  const why = part && closed.get(part);
  // Test chat and Usage keep the section, so "back" returns to it.
  const go = (next: string, view: SetupView = section) =>
    router.push(`/agents?${new URLSearchParams({ tab: next, ...(view !== 'home' && { section: view }) })}`, { scroll: false });
  const setup = () => go('setup');
  const [stamp, setStamp] = useState(0);
  const changed = useCallback(() => setStamp((n) => n + 1), []);
  const away = tab === 'test' || tab === 'usage' || tab === 'exam' || tab === 'lab';
  const inside = away || section !== 'home';

  if (why) return <ClosedNotice why={why} />;
  return (
    <div className="max-w-5xl">
      {inside ? null : (
        <div className="mb-6">
          <h1 className="text-foreground flex max-lg:hidden items-center gap-2 text-2xl font-bold tracking-tight">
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
      {tab === 'exam' && !profileLoading ? (
        canEditSettings ? <Exam onBack={setup} onOpen={(view) => go('setup', view)} onChanged={changed} /> : (
          <PanelFrame title={tExam('title')} description={tExam('text')} onBack={setup} canEdit={false}>{null}</PanelFrame>
        )
      ) : null}
      {tab === 'lab' && !profileLoading ? (
        canEditSettings ? <Lab onBack={setup} onOpen={(view) => go('setup', view)} onChanged={changed} /> : (
          <PanelFrame title={tLab('title')} description={tLab('text')} onBack={setup} canEdit={false}>{null}</PanelFrame>
        )
      ) : null}
      {tab === 'usage' && !profileLoading ? (
        <PanelFrame title={t('usage.title')} description={t('usage.description')} onBack={setup} canEdit={canEditSettings}>
          {canEditSettings ? <AiUsage /> : null}
        </PanelFrame>
      ) : null}
      {/* Stays there, so text that is not saved yet survives a look at the test chat. */}
      <div hidden={away}>
        <AgentSetup
          view={section}
          onView={(view) => go('setup', view)}
          onTest={closed.has('ai.test') ? undefined : () => go('test')}
          onExam={canEditSettings && !closed.has('ai.exam') ? () => go('exam') : undefined}
          onLab={canEditSettings && !closed.has('ai.lab') ? () => go('lab') : undefined}
          stamp={stamp}
          onUsage={canEditSettings && !closed.has('ai.usage') ? () => go('usage') : undefined}
        />
      </div>
    </div>
  );
}
