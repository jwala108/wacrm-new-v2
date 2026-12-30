'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Box, PanelFrame } from '@/components/agents/setup/shared';
import { Meter } from '@/components/settings/billing/parts';
import { SettingsTabs } from '@/components/settings/settings-tabs';
import { Button } from '@/components/ui/button';
import type { ExamProgress } from '@/app/api/ai/exam/runs/[id]/route';
import type { ExamState } from '@/lib/exam/state';
import type { ExamRun } from '@/lib/exam/types';
import { EXAM, useCall } from './parts';
import { PastExams } from './past';
import { Questions } from './questions';
import { Result } from './result';
import { RunDialog } from './run-dialog';
import { Safety } from './safety';

const TABS = ['result', 'questions', 'safety', 'past'] as const;
type Tab = (typeof TABS)[number];

/** AI Agent > Exam: ask the agent what customers ask, before customers do. */
export function Exam({ onBack, onOpen, onChanged }: { onBack: () => void; onOpen: (view: 'talks' | 'knowledge' | 'connection') => void; onChanged: () => void }) {
  const t = useTranslations('Exam');
  const { data, failed, load } = useLoad<ExamState>(EXAM);
  const [tab, setTab] = useState<Tab>('result');
  const [asking, setAsking] = useState(false);
  /** A past exam that is open; without, the newest. */
  const [open, setOpen] = useState<string | null>(null);
  const { busy, call } = useCall();
  const running = data?.runs[0]?.status === 'running' ? data.runs[0] : null;
  const reload = useCallback(async () => {
    await load();
    onChanged();
  }, [load, onChanged]);

  const frame = (children: React.ReactNode, aside?: React.ReactNode) => (
    <PanelFrame title={t('title')} description={t('text')} onBack={onBack} canEdit aside={aside}>{children}</PanelFrame>
  );
  if (!data) return frame(<Waiting failed={failed} onRetry={load} />);

  if (!data.model) {
    return frame(
      <Box className="space-y-3">
        <p className="text-base font-semibold">{t('connectFirst')}</p>
        <Button size="lg" onClick={() => onOpen('connection')}>{t('connect')}</Button>
      </Box>,
    );
  }
  const write = async () => {
    const written = await call<{ added: number }>(`${EXAM}/questions/write`, 'POST', { what: 'questions' });
    if (!written) return;
    await call(`${EXAM}/questions/write`, 'POST', { what: 'safety' });
    await load();
    setTab('questions');
  };
  if (data.questions.length === 0 && data.runs.length === 0) {
    const services = data.sections.filter((s) => s.kind === 'service' && s.is_active).length;
    return frame(
      <Box className="space-y-3">
        <p className="text-base font-semibold">{t(services ? 'firstTitle' : 'noKnowledge')}</p>
        <p className="max-w-[65ch] text-muted-foreground">{services ? t('firstText', { count: services }) : t('noKnowledgeText')}</p>
        {services ? (
          <Button size="lg" disabled={busy} onClick={() => void write()}>
            {busy ? <Loader2 className="animate-spin" /> : null}{t(busy ? 'writing' : 'writeQuestions')}
          </Button>
        ) : <Button size="lg" onClick={() => onOpen('knowledge')}>{t('openKnowledge')}</Button>}
      </Box>,
    );
  }

  const done = data.runs.filter((r) => r.status !== 'running');
  const shown = done.find((r) => r.id === open) ?? done[0] ?? null;
  return frame(
    <>
      <SettingsTabs label={t('title')} value={tab} onPick={(next: Tab) => { setTab(next); setOpen(null); }} tabs={TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))} />
      {running ? <Running run={running} onEnd={() => { setOpen(null); setTab('result'); void reload(); }} /> : null}
      {tab === 'result' ? (
        shown ? (
          <Result
            key={shown.id}
            run={shown}
            before={done.slice(done.indexOf(shown) + 1).find((r) => r.status === 'done') ?? null}
            state={data}
            isNewest={shown === done[0]}
            onRun={running ? undefined : () => setAsking(true)}
            onNewest={() => setOpen(null)}
            onOpen={onOpen}
            onChanged={reload}
          />
        ) : running ? null : (
          <Box className="space-y-3">
            <p className="text-base font-semibold">{t('noRuns')}</p>
            <p className="max-w-[65ch] text-muted-foreground">{t('noRunsText', { count: data.questions.filter((q) => q.is_on).length })}</p>
            <Button size="lg" onClick={() => setAsking(true)}>{t('run')}</Button>
          </Box>
        )
      ) : tab === 'questions' ? (
        <Questions state={data} onChanged={load} />
      ) : tab === 'safety' ? (
        <Safety state={data} onChanged={load} />
      ) : (
        <PastExams runs={done} onOpen={(id) => { setOpen(id); setTab('result'); }} />
      )}
      {asking ? <RunDialog state={data} onClose={() => setAsking(false)} onStarted={() => { setAsking(false); setTab('result'); void load(); }} /> : null}
    </>,
    <Button size="lg" disabled={Boolean(running)} onClick={() => setAsking(true)}>{t('run')}</Button>,
  );
}

const EVERY_MS = 2_000;

function Running({ run, onEnd }: { run: ExamRun; onEnd: () => void }) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const [now, setNow] = useState<ExamProgress | null>(null);
  const [end] = useState(() => ({ call: onEnd }));
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const res = await fetch(`${EXAM}/runs/${run.id}?progress=1`).catch(() => null);
      const next = res?.ok ? ((await res.json().catch(() => null)) as ExamProgress | null) : null;
      if (gone) return;
      if (next) setNow(next);
      if (next && next.status !== 'running') return end.call();
      timer = setTimeout(() => void ask(), EVERY_MS);
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [run.id, end]);
  return (
    <Box className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base font-semibold">{t('running')}</p>
        <Button variant="outline" size="lg" disabled={busy} onClick={async () => {
          if (!window.confirm(t('stopConfirm'))) return;
          if (await call(`${EXAM}/runs/${run.id}`, 'PATCH', { stop: true })) toast.success(t('stoppedToast'));
        }}>{t('stop')}</Button>
      </div>
      <Meter percent={now?.all ? (now.done / now.all) * 100 : 0} label={t('running')} />
      <p role="status" className="text-muted-foreground">{now ? `${t('progress', { done: now.done, all: now.all })} ` : ''}{t('leave')}</p>
    </Box>
  );
}
