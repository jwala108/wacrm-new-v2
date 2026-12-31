'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { useFeature } from '@/hooks/use-view';
import type { Part } from '@/lib/features/registry';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useSetupSkip } from '@/hooks/use-setup-skip';
import { canEditSettings } from '@/lib/auth/roles';
import { invalidateAiAccountStatus } from '@/lib/ai/account-status-cache';
import type { ScoreSettings } from '@/lib/ai/lead-score';
import type { KnowledgeSection } from '@/lib/ai/sections';

import { ConnectionPanel } from './connection-panel';
import { FirstReplyPanel } from './first-reply-panel';
import { FirstVisit } from './first-visit';
import { HandoverPanel } from './handover-panel';
import { QuickRepliesPanel } from './quick-replies-panel';
import { KnowledgePanel } from './knowledge-panel';
import { ScorePanel } from './score-panel';
import { SetupHome } from './setup-home';
import { StagesPanel } from './stages-panel';
import { TalksPanel } from './talks-panel';
import {
  api,
  errorText,
  isAgentOn,
  type AgentConfig,
  type AgentSetupData,
  type StagesData,
} from './shared';

export const SETUP_VIEWS = [
  'home', 'knowledge', 'talks', 'connection', 'stages', 'score', 'handover', 'first-reply', 'quick-replies',
] as const;
export type SetupView = (typeof SETUP_VIEWS)[number];
/** What the owner or the agency can hide of it. */
export const SETUP_PARTS: Partial<Record<SetupView, Part>> = {
  knowledge: 'ai.knowledge', talks: 'ai.talks', connection: 'ai.connection', stages: 'ai.stages',
  score: 'ai.score', handover: 'ai.handover', 'first-reply': 'ai.first', 'quick-replies': 'ai.quick',
};

/** One overview, one screen per feature. The address of the page says which. */
export function AgentSetup({
  view,
  onView: setView,
  onTest,
  onUsage,
  onExam,
  onLab,
  stamp,
}: {
  view: SetupView;
  onView: (view: SetupView) => void;
  onTest?: () => void;
  onUsage?: () => void;
  onExam?: () => void;
  onLab?: () => void;
  /** Another number: something changed elsewhere, load again. */
  stamp: number;
}) {
  const t = useTranslations('Agents.setup');
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const { skipped, setSkipped } = useSetupSkip('agents');
  const canReply = useFeature('ai_replies');
  const [data, setData] = useState<AgentSetupData | null>(null);
  const [failed, setFailed] = useState(false);
  const loadedAccount = useRef<string | null>(null);
  const loadedStamp = useRef(stamp);

  const reload = useCallback(async () => {
    try {
      const [config, knowledge, stages, score] = await Promise.all([
        api<AgentConfig>('/api/ai/config'),
        api<{ sections: KnowledgeSection[] }>('/api/ai/knowledge'),
        api<StagesData>('/api/ai/lead-stages'),
        api<ScoreSettings>('/api/ai/lead-score'),
      ]);
      setData({ config, sections: knowledge.sections, stages, score });
      setFailed(false);
      invalidateAiAccountStatus();
    } catch (err) {
      toast.error(errorText(err, t('loadFailed')));
      setFailed(true);
    }
  }, [t]);

  useEffect(() => {
    if (!accountId || loadedAccount.current === accountId) return;
    loadedAccount.current = accountId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [accountId, reload]);

  useEffect(() => {
    if (loadedStamp.current === stamp) return;
    loadedStamp.current = stamp;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [stamp, reload]);

  const home = () => setView('home');
  // Needs nothing of the agent itself.
  if (view === 'quick-replies') return <QuickRepliesPanel onBack={home} />;
  if (view === 'first-reply') return <FirstReplyPanel onBack={home} onConnect={() => setView('connection')} />;
  if (!data || profileLoading) {
    return failed ? (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-16 text-sm">
        {t('loadFailed')}
        <Button variant="outline" onClick={() => void reload()}>
          {t('tryAgain')}
        </Button>
      </div>
    ) : (
      <div className="text-muted-foreground flex items-center justify-center py-16 text-sm">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
      </div>
    );
  }

  const panel = { data, canEdit, reload, onBack: home, onExam };
  switch (view) {
    case 'knowledge':
      return <KnowledgePanel {...panel} />;
    case 'talks':
      return <TalksPanel key={JSON.stringify(data.config.draft ?? null)} {...panel} onTest={onTest} />;
    case 'stages':
      return <StagesPanel {...panel} canDecide={accountRole !== 'viewer'} />;
    case 'score':
      return <ScorePanel {...panel} />;
    case 'handover':
      return <HandoverPanel {...panel} />;
    case 'connection':
      return <ConnectionPanel {...panel} />;
  }

  // An account that is already running, or wrote its own instructions, has
  // been here before.
  const isNew =
    !data.config.configured ||
    (!data.sections.some((s) => s.kind === 'service') &&
      !data.config.system_prompt &&
      !isAgentOn(data.config));
  return isNew && !skipped && canReply ? (
    <FirstVisit
      onSkip={() => void setSkipped(true)}
      data={data}
      canEdit={canEdit}
      reload={reload}
      onOpen={setView}
      onTest={onTest}
      onUsage={onUsage}
    />
  ) : (
    <SetupHome
      isNew={isNew}
      data={data}
      canEdit={canEdit}
      reload={reload}
      onOpen={setView}
      onTest={onTest}
      onUsage={onUsage}
      onExam={onExam}
      onLab={onLab}
    />
  );
}
