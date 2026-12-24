'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  BookOpen,
  ChevronRight,
  Flag,
  Gauge,
  MessageCircle,
  Plug,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { choiceFromConfig } from '@/lib/ai/presets';
import { cn } from '@/lib/utils';

import type { SetupView } from './agent-setup';
import { useProviderLabel } from './connection-form';
import {
  Box,
  api,
  errorText,
  isAgentOn,
  openQuestionCount,
  type AgentSetupData,
} from './shared';

export interface HomeProps {
  data: AgentSetupData;
  canEdit: boolean;
  reload: () => Promise<void>;
  onOpen: (view: SetupView) => void;
  onTest: () => void;
}

export function SetupHome({
  data,
  canEdit,
  reload,
  onOpen,
  onTest,
}: HomeProps) {
  const t = useTranslations('Agents.setup');
  const providerLabel = useProviderLabel();
  const [saving, setSaving] = useState(false);
  const { config, sections, stages, score } = data;
  const on = isAgentOn(config);
  const questions = openQuestionCount(sections);
  const leads = stages.pending.length;
  const services = sections.filter((s) => s.kind === 'service');
  const ruled = stages.stages.filter(
    (s) => !s.is_default && s.mode !== 'manual' && s.rule
  );

  const flip = async (next: boolean) => {
    setSaving(true);
    try {
      await api('/api/ai/config', 'PATCH', { auto_reply_enabled: next });
      await reload();
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Box className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground flex flex-wrap items-center gap-2 text-base font-semibold">
            {on ? t('home.on') : t('home.off')}
            <Badge
              variant="outline"
              className={cn(
                on &&
                  'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              )}
            >
              {on ? t('home.replying') : t('home.notReplying')}
            </Badge>
          </p>
          <p className="text-muted-foreground mt-0.5">
            {on ? t('home.onHint') : t('home.offHint')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="lg" onClick={onTest}>
            {t('testIt')}
          </Button>
          <Switch
            checked={on}
            onCheckedChange={flip}
            disabled={!canEdit || saving}
            aria-label={t('home.switchLabel')}
          />
        </div>
      </Box>

      {questions + leads > 0 && (
        <Box
          tone="attention"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <p className="text-foreground font-semibold">
            {t('home.needYou', { count: questions + leads })}
          </p>
          <div className="flex flex-wrap gap-2">
            {questions > 0 && (
              <Button
                variant="outline"
                size="lg"
                onClick={() => onOpen('knowledge')}
              >
                {t('home.answerQuestions', { count: questions })}
              </Button>
            )}
            {leads > 0 && (
              <Button
                variant="outline"
                size="lg"
                onClick={() => onOpen('stages')}
              >
                {t('home.checkLeads', { count: leads })}
              </Button>
            )}
          </div>
        </Box>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <HomeCard
          icon={BookOpen}
          title={t('knowledge.title')}
          status={
            services.length === 0
              ? t('home.noServices')
              : t('knowledge.count', {
                  count: services.length,
                  on: services.filter((s) => s.is_active).length,
                })
          }
          onClick={() => onOpen('knowledge')}
          className="sm:col-span-2"
        />
        <HomeCard
          icon={MessageCircle}
          title={t('talks.title')}
          status={
            config.system_prompt ? t('home.ownStyle') : t('home.readyStyle')
          }
          onClick={() => onOpen('talks')}
        />
        <HomeCard
          icon={Flag}
          title={t('stages.title')}
          status={
            ruled.length === 0
              ? t('home.noRules')
              : t('home.rules', { count: ruled.length })
          }
          onClick={() => onOpen('stages')}
        />
        <HomeCard
          icon={Gauge}
          title={t('score.title')}
          status={
            !score.enabled
              ? t('score.off')
              : score.rules
                ? t('score.ownRules')
                : t('score.usualRules')
          }
          onClick={() => onOpen('score')}
        />
        <HomeCard
          icon={Users}
          title={t('handover.title')}
          status={
            config.handoff_agent_id ? t('home.toMember') : t('home.toQueue')
          }
          onClick={() => onOpen('handover')}
        />
        <HomeCard
          icon={Plug}
          title={t('connection.title')}
          status={t('home.connected', {
            provider: providerLabel(
              choiceFromConfig(config.provider ?? 'openai', config.base_url)
            ),
          })}
          onClick={() => onOpen('connection')}
          className="sm:col-span-2"
        />
      </div>
    </div>
  );
}

function HomeCard({
  icon: Icon,
  title,
  status,
  onClick,
  className,
}: {
  icon: typeof BookOpen;
  title: string;
  status: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'border-border bg-card hover:border-primary/50 focus-visible:ring-ring flex items-center gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
        className
      )}
    >
      <span className="bg-primary/15 text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
        <Icon className="h-4.5 w-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-foreground block font-semibold">{title}</span>
        <span className="text-muted-foreground block truncate text-sm">
          {status}
        </span>
      </span>
      <ChevronRight className="text-muted-foreground h-4 w-4 shrink-0" />
    </button>
  );
}
