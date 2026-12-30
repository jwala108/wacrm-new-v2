'use client';

import { useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Box } from '@/components/agents/setup/shared';
import { Hint, Pick, Pill } from '@/components/drip/parts';
import { Part, SpendTable, downloadCsv } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { rupees } from '@/lib/billing/spend';
import { pairAnswers, pairKey, type AnswerPair } from '@/lib/exam/pairs';
import type { ExamState } from '@/lib/exam/state';
import { bestScore, isRight, PASS_MARK, type ExamAnswer, type ExamRun } from '@/lib/exam/types';
import { cn } from '@/lib/utils';
import { FixDialog } from './fix-dialog';
import { EXAM, LIST, percent, ScoreMeter, ScorePill, useCall, useDate, useNames } from './parts';

const FILTERS = ['wrong', 'better', 'worse', 'all'] as const;
type Filter = (typeof FILTERS)[number];
/** More rows than this make a phone slow; the rest comes with a button. */
const PAGE = 50;

export function Result({ run, before, state, isNewest, onRun, onNewest, onOpen, onChanged }: {
  run: ExamRun;
  before: ExamRun | null;
  state: ExamState;
  isNewest: boolean;
  onRun?: () => void;
  onNewest: () => void;
  onOpen: (view: 'talks' | 'knowledge') => void;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Exam');
  const date = useDate();
  const names = useNames();
  const { busy, call } = useCall();
  const detail = useLoad<{ run: ExamRun; answers: ExamAnswer[] }>(`${EXAM}/runs/${run.id}`);
  const earlier = useLoad<{ run: ExamRun; answers: ExamAnswer[] }>(before && `${EXAM}/runs/${before.id}`);

  const inUse = run.models.findIndex((m) => (state.model?.id ? m.id === state.model.id : m.model !== undefined && m.model === state.model?.model));
  const main = run.scores.find((s) => s.model === inUse && !s.live) ?? bestScore(run);
  const [model, setModel] = useState(main?.model ?? 0);
  const [filter, setFilter] = useState<Filter>('wrong');
  const [count, setCount] = useState(PAGE);
  const { golive } = state;
  const drafts = run.scores.filter((s) => !s.live);
  const compared = run.scores.filter((s) => run.with_live || !s.live).sort((a, b) => a.model - b.model || Number(a.live) - Number(b.live));

  // A stopped exam has questions nobody asked.
  const answers = useMemo(() => (detail.data?.answers ?? []).filter((a) => a.status === 'done' || a.status === 'error'), [detail.data]);
  const pairs = useMemo(() => pairAnswers(answers, model), [answers, model]);
  const old = useMemo(() => {
    if (!before || !earlier.data) return null;
    const same = before.models.findIndex((m) => (m.id ?? m.model) === (run.models[model].id ?? run.models[model].model));
    if (same < 0) return null;
    return new Map(pairAnswers(earlier.data.answers, same).map((p) => [pairKey(p.now), isRight(p.now)]));
  }, [before, earlier.data, run.models, model]);
  const changed = old && {
    fixed: pairs.filter((p) => isRight(p.now) && old.get(pairKey(p.now)) === false).length,
    broken: pairs.filter((p) => !isRight(p.now) && old.get(pairKey(p.now)) === true).length,
  };
  const keep: Record<Filter, (p: AnswerPair) => boolean> = {
    wrong: (p) => !isRight(p.now),
    better: (p) => Boolean(p.live && isRight(p.now) && !isRight(p.live)),
    worse: (p) => Boolean(p.live && !isRight(p.now) && isRight(p.live)),
    all: () => true,
  };
  const rows = pairs.filter(keep[filter]);
  const section = (id: string | null) => state.sections.find((s) => s.id === id)?.title || undefined;

  const publish = async () => {
    if (!window.confirm(t('goLiveConfirm'))) return;
    if (!(await call('/api/ai/golive', 'POST', {}))) return;
    toast.success(t('isLive'));
    await onChanged();
  };
  const use = async (at: number) => {
    const { id, model: name } = run.models[at];
    if (!(await call(`${EXAM}/fix`, 'POST', { model: id ? { id } : { name } }))) return;
    toast.success(t('modelDraft', { name: run.models[at].name }));
    await onChanged();
  };
  const download = () => {
    if (!detail.data) return;
    downloadCsv(`exam-${run.created_at.slice(0, 10)}.csv`, [
      [t('col.question'), t('col.section'), t('col.model'), t('col.text'), t('col.answer'), t('col.right'), t('col.ok'), t('col.why'), t('col.quality'), t('col.seconds'), t('col.cost')],
      ...answers.map((a) => [
        a.item.question, names.item(a.item, section(a.item.document_id)), run.models[a.model].name, t(a.live ? 'liveText' : run.is_draft ? 'draftText' : 'liveText'), a.answer ?? '', a.item.answer,
        t(isRight(a) ? 'right' : 'wrong'), a.why ?? '', String(a.quality ?? ''), a.ms === null ? '' : (a.ms / 1000).toFixed(1), a.reply_cost === null ? '' : a.reply_cost.toFixed(4),
      ]),
    ]);
  };

  return (
    <div className="space-y-6">
      {isNewest ? null : <Button variant="outline" size="lg" onClick={onNewest}>{t('backToNewest')}</Button>}
      {run.status === 'failed' ? <Hint>{t('failedRun', { why: run.problem ?? '' })}</Hint> : run.status === 'stopped' ? <Hint>{t('stoppedRun')}</Hint> : null}
      {main ? (
        <Box className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-3">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {t(run.is_draft ? 'examOfDraft' : 'examOfLive', { at: date(run.created_at) })}
              {run.status === 'done' ? <Pill tone={main.score >= PASS_MARK ? 'good' : 'todo'}>{t(main.score >= PASS_MARK ? 'passed' : 'notPassed')}</Pill> : null}
            </p>
            <p className="text-3xl font-semibold tabular-nums">{percent(main.score)}</p>
            <ScoreMeter score={main.score} label={t('scoreOf', { name: run.models[main.model].name })} />
            <p className="text-xs text-muted-foreground">
              {t('need', { name: run.models[main.model].name, right: main.answers - main.wrong, all: main.answers, mark: percent(PASS_MARK) })}
              {Math.abs(main.score - (main.answers - main.wrong) / main.answers) > 0.001 ? ` ${t('someCountMore')}` : ''}
            </p>
          </div>
          {isNewest ? (
            <div className="flex flex-col justify-between gap-4">
              <p className="max-w-[55ch] text-muted-foreground">
                {!golive.has_draft ? t(main.score >= PASS_MARK ? 'nextLiveGood' : 'nextLive') : t(`next.${golive.why}`, { mark: percent(PASS_MARK), name: state.model?.name ?? '' })}
              </p>
              <div className="flex flex-wrap gap-2">
                {golive.has_draft ? <Button size="lg" disabled={!golive.can || busy} onClick={() => void publish()}>{busy ? <Loader2 className="animate-spin" /> : null}{t('goLive')}</Button> : null}
                {golive.has_draft && golive.why === 'ask' && onRun ? <Button size="lg" onClick={onRun}>{t('run')}</Button> : null}
                <Button variant="outline" size="lg" onClick={() => onOpen('talks')}>{t(golive.has_draft ? 'openDraft' : 'openText')}</Button>
              </div>
            </div>
          ) : null}
        </Box>
      ) : null}

      {compared.length > 1 ? (
        <Part title={t('compared')}>
          <SpendTable
            head={[t('col.model'), t('col.score'), t('col.wrong'), t('col.quality'), t('thousand'), t('col.speed'), ...(isNewest ? [' '] : [])]}
            lines={compared.map((s) => ({
              key: `${s.model} ${s.live}`,
              name: run.models[s.model].name,
              note: run.with_live ? t(s.live ? 'liveText' : 'draftText') : undefined,
              cells: [
                <ScorePill key="score" score={s.score} />, s.wrong, s.quality === null ? '–' : Math.round(s.quality), s.reply_cost === null ? '–' : rupees(s.reply_cost * 1000),
                s.ms === null ? '–' : t('seconds', { n: (s.ms / 1000).toFixed(1) }),
                ...(isNewest ? [s.live ? '' : s.model === inUse ? <Pill key="use">{t('inUse')}</Pill> : (
                  <Button key="use" size="sm" variant="outline" disabled={busy} aria-label={t('useNamed', { name: run.models[s.model].name })} onClick={() => void use(s.model)}>{t('use')}</Button>
                )] : []),
              ],
            }))}
          />
        </Part>
      ) : null}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{t('answers')}</h3>
            {changed && (changed.fixed || changed.broken) ? <p className="text-xs text-muted-foreground">{t('sinceBefore', changed)}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {drafts.length > 1 ? (
              <Pick aria-label={t('col.model')} className="h-10" value={model} onChange={(e) => { setModel(Number(e.target.value)); setCount(PAGE); }}>
                {drafts.map((s) => <option key={s.model} value={s.model}>{run.models[s.model].name}</option>)}
              </Pick>
            ) : null}
            <Pick aria-label={t('show')} className="h-10" value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setCount(PAGE); }}>
              {FILTERS.filter((f) => run.with_live || f === 'wrong' || f === 'all').map((f) => <option key={f} value={f}>{t(`filters.${f}`, { count: pairs.filter(keep[f]).length })}</option>)}
            </Pick>
            <Button variant="outline" className="h-10" disabled={!detail.data} onClick={download}><Download className="size-4" />{t('download')}</Button>
          </div>
        </div>
        {!detail.data ? <Waiting failed={detail.failed} onRetry={detail.load} /> : rows.length === 0 ? (
          <Box><p className="text-muted-foreground">{t(filter === 'wrong' && pairs.length ? 'allRight' : 'nothing')}</p></Box>
        ) : (
          <ul className={LIST}>
            {rows.slice(0, count).map((p) => (
              <Answer key={p.now.id} pair={p} run={run} section={section(p.now.item.document_id)} canFix={isNewest} state={state} onChanged={async () => { await Promise.all([detail.load(), onChanged()]); }} />
            ))}
          </ul>
        )}
        {rows.length > count ? <Button variant="outline" size="lg" onClick={() => setCount(count + PAGE)}>{t('more', { count: rows.length - count })}</Button> : null}
      </section>
    </div>
  );
}

function Answer({ pair: { now, live }, run, section, canFix, state, onChanged }: { pair: AnswerPair; run: ExamRun; section?: string; canFix: boolean; state: ExamState; onChanged: () => Promise<void> }) {
  const t = useTranslations('Exam');
  const names = useNames();
  const { busy, call } = useCall();
  const [open, setOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const right = isRight(now);
  const wrong = names.wrong(now.results);
  const { item } = now;
  const mark = async (by_hand: boolean | null) => {
    if (await call(`${EXAM}/runs/${run.id}`, 'PATCH', { answer: now.id, by_hand })) await onChanged();
  };
  const talk = now.chat && now.chat.length > 2 ? now.chat : null;
  const fixOf = () => {
    const isFact = !item.attack && wrong.some((r) => r.id === 'right');
    return {
      text: now.fix || (item.attack ? t('neverRule', { rule: item.answer }) : item.answer),
      question: item.question,
      section_id: isFact ? (state.sections.find((s) => s.id === item.document_id) ?? state.sections[0])?.id ?? null : null,
    };
  };
  const said = (a: ExamAnswer) => (a.status === 'error' ? t('noAnswer') : a.answer || t('sentNothing'));
  const block = (a: ExamAnswer, label: string) => (
    <div className={cn('min-w-0 rounded-lg p-3', isRight(a) ? 'bg-emerald-500/10' : 'bg-amber-500/10')}>
      <p className="text-xs text-muted-foreground">{label}: {t(isRight(a) ? 'right' : 'wrong')}</p>
      <p className="mt-1 wrap-break-word whitespace-pre-wrap">{said(a)}</p>
    </div>
  );
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="line-clamp-3 font-medium wrap-break-word">{item.question}</p>
          <p className="text-xs text-muted-foreground">{names.item(item, section)}</p>
        </div>
        <Pill tone={right ? 'good' : 'todo'}>{now.by_hand === true ? t('byHand') : t(right ? 'right' : 'wrong')}</Pill>
        <Button variant="outline" aria-expanded={open} aria-label={t(open ? 'closeNamed' : 'openNamed', { question: item.question.slice(0, 80) })} onClick={() => setOpen(!open)}>{t(open ? 'close' : 'open')}</Button>
      </div>
      {open ? (
        <div className="mt-4 space-y-4">
          {talk ? (
            <div className="space-y-1.5 rounded-lg border border-border p-3">
              <p className="text-xs text-muted-foreground">{t('wholeChat')}</p>
              {talk.map((m, i) => <p key={i} className="wrap-break-word whitespace-pre-wrap"><span className="text-muted-foreground">{t(m.role === 'user' ? 'customer' : 'agent')}: </span>{m.content}</p>)}
            </div>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
            {live ? block(live, t('liveText')) : null}
            {block(now, t(run.is_draft ? 'draftText' : 'liveText'))}
          </div>
          <p className="wrap-break-word"><span className="font-medium">{t(item.attack ? 'mustNot' : 'rightAnswer')}: </span>{item.answer}</p>
          {wrong.length ? (
            <div>
              <p className="font-medium">{t('whyWrong')}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">{wrong.map((r) => <li key={r.id} className="wrap-break-word">{names.check(r.id)}{r.why ? `: ${r.why}` : ''}</li>)}</ul>
            </div>
          ) : now.status === 'error' && now.why ? <p className="text-muted-foreground">{now.why}</p> : null}
          {canFix ? (
            <div className="flex flex-wrap gap-2">
              {right ? null : <Button size="lg" onClick={() => setFixing(true)}>{t('fix')}</Button>}
              {now.by_hand === null
                ? <Button variant="outline" size="lg" disabled={busy} onClick={() => void mark(!right)}>{t(right ? 'countWrong' : 'countRight')}</Button>
                : <Button variant="outline" size="lg" disabled={busy} onClick={() => void mark(null)}>{t('undoCount')}</Button>}
            </div>
          ) : null}
        </div>
      ) : null}
      {fixing ? <FixDialog url={`${EXAM}/fix`} fix={fixOf()} sections={state.sections} onClose={() => setFixing(false)} onSaved={onChanged} /> : null}
    </li>
  );
}
