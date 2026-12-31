'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Box } from '@/components/agents/setup/shared';
import { useShows } from '@/hooks/use-view';
import { Hint, Pill } from '@/components/drip/parts';
import { FixDialog } from '@/components/exam/fix-dialog';
import { EXAM, LIST, useCall, useDate } from '@/components/exam/parts';
import { Meter } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import type { LabState } from '@/lib/lab/state';
import { change, LIE_CAP, PART_IDS, PARTS, runScore, scoreOf, type Finding, type LabChat, type LabRun } from '@/lib/lab/types';
import { cn } from '@/lib/utils';
import { LAB, LabPill } from './parts';

type Detail = { run: LabRun; chats: LabChat[] };

export function Result({ run, before, state, isNewest, onNewest, onOpen, onChanged }: {
  run: LabRun;
  before?: LabRun;
  state: LabState;
  isNewest: boolean;
  onNewest: () => void;
  onOpen: (view: 'talks') => void;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Lab');
  const date = useDate();
  const { data, failed, load } = useLoad<Detail>(`${LAB}/runs/${run.id}`);
  // A stopped run has chats that never ended.
  const chats = useMemo(
    () => (data?.chats ?? []).filter((c) => c.status === 'done' || c.status === 'error').sort((a, b) => (a.score ?? -1) - (b.score ?? -1)),
    [data],
  );
  const judged = chats.flatMap((c) => (c.parts ? [scoreOf(c.parts, c.findings).parts] : []));
  const mistakes = chats.flatMap((c) => c.findings).filter((f) => !f.state).length;
  const score = runScore(run);
  const points = run.status === 'done' ? change(run, before) : null;
  return (
    <div className="space-y-6">
      {isNewest ? null : <Button variant="outline" size="lg" onClick={onNewest}>{t('backToNewest')}</Button>}
      {run.status === 'failed' ? <Hint>{t('failedRun', { why: run.problem ?? '' })}</Hint> : run.status === 'stopped' ? <Hint>{t('stoppedRun')}</Hint> : null}
      {score === null ? null : (
        <Box className="grid items-center gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="font-medium">{t(run.is_draft ? 'runOfDraft' : 'runOfLive', { name: run.model.name, at: date(run.created_at) })}</p>
            <p className="flex flex-wrap items-center gap-3">
              <span className="text-3xl font-semibold tabular-nums">{score}</span>
              {points === null ? null : <Pill tone={points > 0 ? 'good' : points < 0 ? 'todo' : 'plain'}>{t('points', { way: points > 0 ? 'up' : points < 0 ? 'down' : 'same', by: Math.abs(points) })}</Pill>}
            </p>
            <p className="text-xs text-muted-foreground">{t('average', { count: run.scores.length })}</p>
          </div>
          {isNewest && data ? (
            <div className="space-y-3">
              <p className="max-w-[55ch] text-muted-foreground">{t(mistakes ? 'nextFix' : state.has_draft ? 'nextDraft' : 'nextGood', { count: mistakes })}</p>
              <Button variant="outline" size="lg" onClick={() => onOpen('talks')}>{t(state.has_draft ? 'openDraft' : 'openText')}</Button>
            </div>
          ) : null}
        </Box>
      )}
      {judged.length ? (
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          {PART_IDS.map((id) => {
            const of = judged.reduce((n, p) => n + p[id], 0) / judged.length;
            return (
              <div key={id} className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt>{t(`parts.${id}`)}</dt>
                  <dd className="font-medium tabular-nums">{t('of', { points: Math.floor((of * PARTS[id]) / 100), all: PARTS[id] })}</dd>
                </div>
                <Meter percent={of} label={t(`parts.${id}`)} />
              </div>
            );
          })}
        </dl>
      ) : null}
      {!data ? <Waiting failed={failed} onRetry={load} /> : chats.length === 0 ? <Box><p className="text-muted-foreground">{t('noChats')}</p></Box> : (
        <ul className={LIST}>
          {chats.map((chat) => (
            <Chat key={chat.id} chat={chat} runId={run.id} canFix={isNewest} state={state} onChanged={async () => { await Promise.all([load(), onChanged()]); }} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Chat({ chat, runId, canFix, state, onChanged }: { chat: LabChat; runId: string; canFix: boolean; state: LabState; onChanged: () => Promise<void> }) {
  const t = useTranslations('Lab');
  const [open, setOpen] = useState(false);
  const { name } = chat.customer;
  const wrong = new Set(chat.findings.filter((f) => f.state !== 'dismissed').map((f) => f.line));
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="font-medium wrap-break-word">{name}</p>
          <p className="text-xs text-muted-foreground wrap-break-word">{chat.status === 'error' ? chat.problem : chat.summary}</p>
        </div>
        <div className="flex items-center gap-3">
          {chat.score === null ? <Pill>{t('didNotWork')}</Pill> : <LabPill score={chat.score} />}
          <Button variant="outline" aria-expanded={open} aria-label={t(open ? 'closeNamed' : 'readNamed', { name })} onClick={() => setOpen(!open)}>{t(open ? 'close' : 'read')}</Button>
        </div>
      </div>
      {open ? (
        <div className="mt-4 space-y-4">
          {chat.findings.map((f, i) => (
            <Mistake key={i} finding={f} at={i} chat={chat} runId={runId} canFix={canFix} state={state} onChanged={onChanged} />
          ))}
          <ol aria-label={t('wholeChat')} className="flex flex-col gap-2 rounded-xl bg-muted p-3 sm:p-4">
            {chat.chat.map((m, i) => (
              <li key={i} className={cn('max-w-[min(85%,30rem)] rounded-xl px-3 py-2 wrap-break-word whitespace-pre-wrap', m.role === 'user' ? 'self-start bg-card' : 'self-end bg-emerald-500/15', wrong.has(i) && 'bg-amber-500/20 ring-2 ring-amber-500')}>
                <span className="sr-only">{t(m.role === 'user' ? 'customer' : 'agent')}: </span>
                {m.end === 'handoff' ? <span className="block text-xs text-muted-foreground">{t('passedOn')}</span> : null}
                {m.end === 'silent' ? <span className="text-muted-foreground">{t('sentNothing')}</span> : m.content}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </li>
  );
}

function Mistake({ finding: f, at, chat, runId, canFix, state, onChanged }: { finding: Finding; at: number; chat: LabChat; runId: string; canFix: boolean; state: LabState; onChanged: () => Promise<void> }) {
  const t = useTranslations('Lab');
  const shows = useShows();
  const { busy, call } = useCall();
  const [editing, setEditing] = useState(false);
  const mark = async (to: Finding['state'] | null) => {
    if (await call(`${LAB}/runs/${runId}`, 'PATCH', { chat: chat.id, finding: at, state: to })) await onChanged();
  };
  const add = async () => {
    if (!(await call(`${LAB}/fix`, 'POST', { text: f.fix }))) return;
    toast.success(t('added'));
    await mark('added');
  };
  /** What the customer had written when the agent went wrong. */
  const asked = chat.chat.findLastIndex((m, i) => i < f.line && m.role === 'user');
  const toExam = async () => {
    const question = {
      question: chat.chat[asked].content, answer: f.right, document_id: f.section_id,
      before: chat.chat.slice(0, asked).filter((m) => m.content).map(({ role, content }) => ({ role, content })),
    };
    if (await call(`${EXAM}/questions`, 'POST', { questions: [question] })) toast.success(t('inExam'));
  };
  const dismissed = f.state === 'dismissed';
  const missing = f.kind === 'missing';
  const section = f.section_id ?? state.sections.find((s) => s.is_active)?.id ?? null;
  return (
    <div className={cn('space-y-2 rounded-lg p-3', dismissed ? 'bg-muted text-muted-foreground' : 'bg-amber-500/10')}>
      <p className="wrap-break-word"><span className="font-semibold">{t(`mistakes.${f.kind}`)}: </span>{f.why}{f.kind === 'made_up' && !dismissed ? ` ${t('capped', { max: LIE_CAP })}` : ''}</p>
      {f.quote ? <p className="wrap-break-word"><span className="font-semibold">{t('wrote')}: </span>“{f.quote}”</p> : null}
      {f.fix ? <p className="wrap-break-word"><span className="font-semibold">{t('fix')}: </span>{f.fix}</p> : null}
      {canFix ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {dismissed ? <Button variant="outline" size="lg" disabled={busy} onClick={() => void mark(null)}>{t('undo')}</Button> : (
            <>
              {f.state === 'added' ? <Pill tone="good">{t('inDraft')}</Pill> : (
                <>
                  {f.fix ? <Button size="lg" disabled={busy} onClick={() => void add()}>{t('addToDraft')}</Button> : null}
                  <Button variant={f.fix ? 'outline' : 'default'} size="lg" onClick={() => setEditing(true)}>{t(missing ? 'writeAnswer' : f.fix ? 'editFirst' : 'writeFix')}</Button>
                </>
              )}
              {f.right && asked >= 0 && shows('ai.exam') ? <Button variant="outline" size="lg" disabled={busy} onClick={() => void toExam()}>{t('toExam')}</Button> : null}
              {f.state === 'added' ? null : <Button variant="outline" size="lg" disabled={busy} onClick={() => void mark('dismissed')}>{t('noMistake')}</Button>}
            </>
          )}
        </div>
      ) : null}
      {editing ? (
        <FixDialog url={`${LAB}/fix`} title={t(missing ? 'writeAnswer' : 'fix')} sections={state.sections}
          fix={{ text: f.fix, question: f.question || (asked >= 0 ? chat.chat[asked].content : ''), section_id: missing ? section : null }}
          onClose={() => setEditing(false)} onSaved={() => mark('added')} />
      ) : null}
    </div>
  );
}
