'use client';

import { useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Box, PanelFrame } from '@/components/agents/setup/shared';
import { useCall } from '@/components/exam/parts';
import { RunProgress } from '@/components/exam/run-progress';
import { SettingsTabs } from '@/components/settings/settings-tabs';
import { Button } from '@/components/ui/button';
import type { LabState } from '@/lib/lab/state';
import { Customers } from './customers';
import { LAB } from './parts';
import { PastRuns } from './past';
import { Result } from './result';
import { RunDialog } from './run-dialog';

const TABS = ['result', 'customers', 'past'] as const;
type Tab = (typeof TABS)[number];

/** AI Agent > Lab: test customers chat with the agent, before real ones do. */
export function Lab({ onBack, onOpen, onChanged }: { onBack: () => void; onOpen: (view: 'talks' | 'knowledge' | 'connection') => void; onChanged: () => void }) {
  const t = useTranslations('Lab');
  const { data, failed, load } = useLoad<LabState>(LAB);
  const [tab, setTab] = useState<Tab>('result');
  const [asking, setAsking] = useState(false);
  /** A past run that is open; without, the newest. */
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
  if (data.customers.length === 0 && data.runs.length === 0) {
    const ready = data.sections.some((s) => s.kind === 'service' && s.is_active);
    const create = async () => {
      if (!(await call(`${LAB}/customers/write`, 'POST', {}))) return;
      await load();
      setTab('customers');
    };
    return frame(
      <Box className="space-y-3">
        <p className="text-base font-semibold">{t(ready ? 'firstTitle' : 'noKnowledge')}</p>
        <p className="max-w-[65ch] text-muted-foreground">{t(ready ? 'firstText' : 'noKnowledgeText')}</p>
        {ready ? (
          <Button size="lg" disabled={busy} onClick={() => void create()}>
            {busy ? <Loader2 className="animate-spin" /> : null}{t(busy ? 'writing' : 'create')}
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
      {running ? <RunProgress space="Lab" url={`${LAB}/runs/${running.id}`} onEnd={() => { setOpen(null); setTab('result'); void reload(); }} /> : null}
      {tab === 'result' ? (
        shown ? (
          <Result
            key={shown.id}
            run={shown}
            before={done.slice(done.indexOf(shown) + 1).find((r) => r.status === 'done')}
            state={data}
            isNewest={shown === done[0]}
            onNewest={() => setOpen(null)}
            onOpen={onOpen}
            onChanged={reload}
          />
        ) : running ? null : (
          <Box className="space-y-3">
            <p className="text-base font-semibold">{t('noRuns')}</p>
            <p className="max-w-[65ch] text-muted-foreground">{t('noRunsText', { count: data.customers.filter((c) => c.is_on).length })}</p>
            <Button size="lg" onClick={() => setAsking(true)}>{t('run')}</Button>
          </Box>
        )
      ) : tab === 'customers' ? (
        <Customers customers={data.customers} onChanged={load} />
      ) : (
        <PastRuns runs={done} onOpen={(id) => { setOpen(id); setTab('result'); }} />
      )}
      {asking ? <RunDialog state={data} onClose={() => setAsking(false)} onStarted={() => { setAsking(false); setOpen(null); setTab('result'); void load(); }} /> : null}
    </>,
    <Button size="lg" disabled={Boolean(running)} onClick={() => setAsking(true)}>{t('run')}</Button>,
  );
}
