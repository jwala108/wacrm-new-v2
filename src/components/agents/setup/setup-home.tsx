'use client';

import { Children, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  FlaskConical,
  Clock,
  Gauge,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  PhoneCall,
  Plug,
  UserCheck,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';

import { useFeature, useShows } from '@/hooks/use-view';
import { SetupSkipButton } from '@/components/setup-skip-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { choiceFromConfig } from '@/lib/ai/presets';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

import type { SetupView } from './agent-setup';
import { DraftBar } from './draft-bar';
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
  onTest?: () => void;
  /** Not there for who may not see it. */
  onUsage?: () => void;
  onExam?: () => void;
  onLab?: () => void;
}

export function SetupHome({
  data,
  canEdit,
  reload,
  onOpen,
  onTest,
  onUsage,
  onExam,
  onLab,
  isNew,
}: HomeProps & { isNew: boolean }) {
  const t = useTranslations('Agents.setup');
  const providerLabel = useProviderLabel();
  const shows = useShows();
  const canReply = useFeature('ai_replies');
  const [saving, setSaving] = useState(false);
  const [silent, setSilent] = useState(false);
  const { config, sections, stages, score } = data;
  const on = isAgentOn(config);
  const questions = shows('ai.knowledge') ? openQuestionCount(sections) : 0;
  const leads = shows('ai.stages') ? stages.pending.length : 0;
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
      {isNew ? <SetupSkipButton page="agents" className="px-0" /> : null}
      {on ? <Silenced onFound={setSilent} /> : null}
      <Box className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground flex flex-wrap items-center gap-2 text-base font-semibold">
            {on ? t('home.on') : t('home.off')}
            {!(on && silent) && <Badge
              variant="outline"
              className={cn(
                on &&
                  'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              )}
            >
              {on ? t('home.replying') : t('home.notReplying')}
            </Badge>}
          </p>
          <p className="text-muted-foreground mt-0.5">
            {on ? t('home.onHint') : t('home.offHint')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {onUsage ? (
            <Button variant="outline" size="lg" onClick={onUsage}>
              {t('home.usage')}
            </Button>
          ) : null}
          {canReply && <Switch
            checked={on}
            onCheckedChange={flip}
            disabled={!canEdit || saving}
            aria-label={t('home.switchLabel')}
          />}
        </div>
      </Box>

      <DraftBar data={data} canEdit={canEdit} reload={reload} onExam={onExam} />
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

      <Group title={t('home.answers')}>
        {shows('ai.knowledge') && <HomeCard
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
        />}
        {shows('ai.talks') && <HomeCard
          icon={MessageCircle}
          title={t('talks.title')}
          status={
            config.system_prompt ? t('home.ownStyle') : t('home.readyStyle')
          }
          onClick={() => onOpen('talks')}
        />}
        {shows('ai.connection') && <HomeCard
          icon={Plug}
          title={t('connection.title')}
          status={
            config.configured && config.model_id
              ? t('home.connected', { provider: config.model_name ?? '' })
              : config.configured
              ? t('home.connected', {
                  provider: providerLabel(
                    choiceFromConfig(
                      config.provider ?? 'openai',
                      config.base_url
                    )
                  ),
                })
              : t('home.notConnected')
          }
          onClick={() => onOpen('connection')}
        />}
      </Group>

      <Group title={t('home.test')}>
        {onExam && <HomeCard
          icon={ClipboardCheck}
          title={t('home.exam')}
          status={t(config.has_draft ? 'home.examDraft' : 'home.examText')}
          onClick={onExam}
        />}
        {onLab && <HomeCard icon={FlaskConical} title={t('home.lab')} status={t('home.labText')} onClick={onLab} />}
        {onTest && <HomeCard icon={MessagesSquare} title={t('home.testChat')} status={t('home.testChatText')} onClick={onTest} />}
      </Group>

      <Group title={t('home.leads')}>
        {shows('ai.first') && <FirstReplyCard onClick={() => onOpen('first-reply')} />}
        {shows('ai.stages') && <HomeCard
          icon={UserCheck}
          title={t('stages.title')}
          status={
            ruled.length === 0
              ? t('home.noRules')
              : t('home.rules', { count: ruled.length })
          }
          onClick={() => onOpen('stages')}
        />}
        {shows('ai.score') && <HomeCard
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
        />}
        {shows('ai.handover') && <HomeCard
          icon={Users}
          title={t('handover.title')}
          status={
            config.handoff_agent_id ? t('home.toMember') : t('home.toQueue')
          }
          onClick={() => onOpen('handover')}
        />}
      </Group>

      <ReadyReplies onOpen={onOpen} />
    </div>
  );
}

/** Active automations that answer every message: the AI agent then answers none (auto-reply.ts). */
function Silenced({ onFound }: { onFound: (silent: boolean) => void }) {
  const t = useTranslations('Agents.setup.home');
  const canStop = useCan('automations');
  const { accountId } = useAuth();
  const [found, setFound] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data } = await createClient()
      .from('automations')
      .select('id, name')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match']);
    setFound(data ?? []);
    onFound(Boolean(data?.length));
  }, [accountId, onFound]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!found.length) return null;

  const stop = async () => {
    setBusy(true);
    try {
      await Promise.all(found.map((a) => api(`/api/automations/${a.id}`, 'PATCH', { is_active: false })));
      toast.success(t('stopped'));
    } catch (err) {
      toast.error(errorText(err, t('stopFailed')));
    }
    await load();
    setBusy(false);
  };

  return (
    <Box tone="attention" className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-[1_1_18rem]">
        <p className="text-foreground font-semibold">{t('silent')}</p>
        <p className="text-muted-foreground mt-0.5">
          {t('silentText', { count: found.length, names: found.map((a) => a.name).join(', ') })}
        </p>
      </div>
      {canStop ? (
        <Button variant="outline" size="lg" disabled={busy} onClick={() => void stop()}>
          {t('stopThem', { count: found.length })}
        </Button>
      ) : null}
    </Box>
  );
}

/** Also shown before the AI is set up: these work without it. */
export function ReadyReplies({ onOpen }: Pick<HomeProps, 'onOpen'>) {
  const t = useTranslations('Agents.setup.home');
  const router = useRouter();
  const shows = useShows();
  const { accountId, canEditSettings } = useAuth();
  const [counts, setCounts] = useState<number[] | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let gone = false;
    const db = createClient();
    const count = (table: string) => db.from(table).select('id', { count: 'exact', head: true }).eq('account_id', accountId);
    void Promise.all([
      count('quick_replies'),
      count('automations').eq('is_active', true),
      count('flows').eq('status', 'active'),
    ]).then((all) => {
      if (!gone) setCounts(all.map((r) => r.count ?? 0));
    });
    return () => {
      gone = true;
    };
  }, [accountId]);

  return (
    <Group title={t('ready')}>
      {shows('ai.quick') && <HomeCard
        icon={MessageSquareText}
        title={t('quickReplies')}
        status={counts ? t('replies', { count: counts[0] }) : ' '}
        onClick={() => onOpen('quick-replies')}
      />}
      {shows('ai.automations') && <HomeCard
        icon={Zap}
        title={t('automations')}
        status={counts ? t('active', { count: counts[1] }) : ' '}
        onClick={() => router.push('/automations')}
      />}
      {shows('ai.flows') && <HomeCard
        icon={Workflow}
        title={t('flows')}
        status={counts ? t('active', { count: counts[2] }) : ' '}
        onClick={() => router.push('/flows')}
      />}
      {canEditSettings && shows('ai.calling') && <HomeCard
        icon={PhoneCall}
        title={t('calling')}
        status={t('callingText')}
        onClick={() => router.push('/agents/calling')}
      />}
    </Group>
  );
}

function FirstReplyCard({ onClick }: { onClick: () => void }) {
  const t = useTranslations('Agents.setup.firstReply');
  const { accountId } = useAuth();
  const [on, setOn] = useState<number | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let gone = false;
    void createClient()
      .from('first_replies')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('is_on', true)
      .then(({ count }) => {
        if (!gone) setOn(count ?? 0);
      });
    return () => {
      gone = true;
    };
  }, [accountId]);

  return <HomeCard icon={Clock} title={t('title')} status={on === null ? ' ' : t('status', { count: on })} onClick={onClick} />;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  if (!Children.toArray(children).length) return null;
  return (
    <section className="space-y-2 pt-2">
      <h2 className="text-foreground text-sm font-semibold">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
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
        'border-border bg-card hover:border-primary/50 focus-visible:ring-ring flex min-w-0 items-center gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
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
