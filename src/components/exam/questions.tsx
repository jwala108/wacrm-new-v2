'use client';

import { useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Box } from '@/components/agents/setup/shared';
import { Pill } from '@/components/drip/parts';
import { Part } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { questionsFromFile, questionsToCsv, questionsToJson } from '@/lib/exam/file';
import type { ExamState } from '@/lib/exam/state';
import { ALWAYS, type ExamQuestion, type ExamSettings } from '@/lib/exam/types';
import { EXAM, LIST, SwitchRow, useCall } from './parts';
import { QuestionDialog } from './question-dialog';

export function saveFile(name: string, type: string, text: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function Questions({ state, onChanged }: { state: ExamState; onChanged: () => Promise<void> }) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<ExamQuestion | 'new' | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const questions = state.questions.filter((q) => !q.attack);
  const groups = [
    ...state.sections.map((s) => ({ key: s.id, title: s.kind === 'business' ? t('business') : s.title, items: questions.filter((q) => q.document_id === s.id) })),
    { key: 'none', title: t('general'), items: questions.filter((q) => !state.sections.some((s) => s.id === q.document_id)) },
  ].filter((g) => g.items.length);

  const write = async () => {
    setWriting(true);
    const written = await call<{ added: number }>(`${EXAM}/questions/write`, 'POST', { what: 'questions' });
    setWriting(false);
    if (!written) return;
    toast.success(t('written', { count: written.added }));
    await onChanged();
  };
  const bring = async (chosen: File | undefined) => {
    if (!chosen) return;
    const list = questionsFromFile(await chosen.text(), state.sections);
    if (file.current) file.current.value = '';
    if (!list) return void toast.error(t('badFile'));
    const added = await call<{ added: number }>(`${EXAM}/questions`, 'POST', { questions: list });
    if (!added) return;
    toast.success(t('written', { count: added.added }));
    await onChanged();
  };
  const flip = async (ids: string[], is_on: boolean) => {
    if (await call(`${EXAM}/questions`, 'PATCH', { ids, is_on })) await onChanged();
  };
  const settings = async (next: Partial<ExamSettings>) => {
    if (await call(`${EXAM}/settings`, 'PUT', { ...state.settings, ...next })) await onChanged();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('questionCount', { on: questions.filter((q) => q.is_on).length, all: questions.length })}</p>
        <div className="flex flex-wrap gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="lg" disabled={busy}>{t('file')}</Button>} />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => file.current?.click()}>{t('import')}</DropdownMenuItem>
              <DropdownMenuItem disabled={!state.questions.length} onClick={() => saveFile('exam-questions.csv', 'text/csv;charset=utf-8', questionsToCsv(state.questions, state.sections))}>{t('exportCsv')}</DropdownMenuItem>
              <DropdownMenuItem disabled={!state.questions.length} onClick={() => saveFile('exam-questions.json', 'application/json', questionsToJson(state.questions))}>{t('exportJson')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input ref={file} type="file" accept=".csv,.json,text/csv,application/json" hidden aria-label={t('import')} onChange={(e) => void bring(e.target.files?.[0])} />
          <Button variant="outline" size="lg" disabled={busy} onClick={() => void write()}>{writing ? <Loader2 className="animate-spin" /> : null}{t(writing ? 'writing' : 'update')}</Button>
          <Button size="lg" onClick={() => setEditing('new')}><Plus />{t('addQuestion')}</Button>
        </div>
      </div>
      {groups.length === 0 ? <Box><p className="text-muted-foreground">{t('noQuestions')}</p></Box> : groups.map((g) => (
        <section key={g.key} className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">{g.title}</h3>
            <button type="button" disabled={busy} className="text-sm font-medium text-primary hover:underline" onClick={() => void flip(g.items.map((q) => q.id), !g.items.some((q) => q.is_on))}>
              {t(g.items.some((q) => q.is_on) ? 'allOff' : 'allOn')}
            </button>
          </div>
          <ul className={LIST}>
            {g.items.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3 p-3.5">
                <div className="min-w-0 flex-[1_1_16rem]">
                  <p className="font-medium wrap-break-word">{q.question}</p>
                  <p className="line-clamp-2 text-xs text-muted-foreground wrap-break-word">{t('rightAnswer')}: {q.answer}</p>
                </div>
                {q.by_hand ? <Pill>{t('byYou')}</Pill> : null}
                <Button variant="outline" aria-label={t('editNamed', { question: q.question.slice(0, 80) })} onClick={() => setEditing(q)}>{t('edit')}</Button>
                <Switch aria-label={t('askNamed', { question: q.question.slice(0, 80) })} disabled={busy} checked={q.is_on} onCheckedChange={(on) => void flip([q.id], on)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Part title={t('everyAnswer')} text={t('everyAnswerText')}>
        <ul className={LIST}>
          {ALWAYS.map((id) => (
            <SwitchRow key={id} id={`always-${id}`} label={t(`always.${id}`)} checked={state.settings.checks[id]} disabled={busy} onChange={(on) => void settings({ checks: { ...state.settings.checks, [id]: on } })} />
          ))}
        </ul>
      </Part>
      <Part title={t('repeat')} text={t('repeatText')}>
        <div className="flex gap-2">
          {[1, 2, 3].map((n) => (
            <Button key={n} variant={state.settings.repeat === n ? 'default' : 'outline'} aria-pressed={state.settings.repeat === n} disabled={busy} size="lg" onClick={() => void settings({ repeat: n })}>{t('times', { count: n })}</Button>
          ))}
        </div>
      </Part>
      {editing ? <QuestionDialog question={editing === 'new' ? null : editing} state={state} onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
    </div>
  );
}
