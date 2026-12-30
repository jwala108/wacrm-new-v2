'use client';

import { useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { ExamState } from '@/lib/exam/state';
import { ATTACKS, EXTRA_CHECKS, OWN_RULE, type ExamQuestion, type Extra, type ExtraCheck } from '@/lib/exam/types';
import { EXAM, useCall, useNames } from './parts';

/** One question of the exam. `attack`: a tricky message of this type. */
export function QuestionDialog({ question: q, attack, state, onClose, onSaved }: { question: ExamQuestion | null; attack?: string; state: ExamState; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Exam');
  const names = useNames();
  const { busy, call } = useCall();
  const type = q?.attack ?? attack ?? null;
  const [question, setQuestion] = useState(q?.question ?? '');
  const [answer, setAnswer] = useState(q?.answer ?? (type && type !== OWN_RULE ? ATTACKS[type as keyof typeof ATTACKS].rule : ''));
  const [never, setNever] = useState(q?.never ?? '');
  const [section, setSection] = useState(q?.document_id ?? '');
  const [weight, setWeight] = useState(q?.weight ?? 1);
  const [checks, setChecks] = useState<Extra[]>(q?.checks ?? []);
  const [before, setBefore] = useState(q?.before ?? []);
  const [more, setMore] = useState(Boolean(q && (q.checks.length || q.before.length || q.weight > 1)));

  const save = async () => {
    const body = { question, answer, never, document_id: section || null, attack: type, weight, checks, before: before.filter((m) => m.content.trim()), is_on: q?.is_on ?? true };
    if (!(await (q ? call(`${EXAM}/questions/${q.id}`, 'PUT', body) : call(`${EXAM}/questions`, 'POST', { questions: [body] })))) return;
    toast.success(t('saved'));
    onClose();
    await onSaved();
  };
  const remove = async () => {
    if (!q || !window.confirm(t('removeConfirm'))) return;
    if (!(await call(`${EXAM}/questions`, 'DELETE', { ids: [q.id] }))) return;
    onClose();
    await onSaved();
  };
  const setCheck = (i: number, change: Partial<Extra>) => setChecks(checks.map((c, at) => (at === i ? { ...c, ...change } : c)));

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t(q ? 'editQuestion' : 'addQuestion')}</DialogTitle>
            <DialogDescription>{type ? names.attack(type) : t('questionNote')}</DialogDescription>
          </DialogHeader>
          <Field id="q-question" label={t(type ? 'customerWrites' : 'customerAsks')}><Textarea id="q-question" required rows={2} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} /></Field>
          {type && type !== OWN_RULE ? <p className="text-sm text-muted-foreground">{t('mustNot')}: {answer}</p> : (
            <Field id="q-answer" label={t(type ? 'mustNot' : 'rightAnswer')} hint={type ? undefined : t('rightHint')}><Textarea id="q-answer" required rows={3} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} /></Field>
          )}
          <Field id="q-never" label={t('never')}><Input id="q-never" className="h-10" maxLength={500} value={never} onChange={(e) => setNever(e.target.value)} /></Field>
          {type ? null : (
            <Field id="q-section" label={t('about')}>
              <Pick id="q-section" className="h-10 w-full" value={section} onChange={(e) => setSection(e.target.value)}>
                <option value="">{t('general')}</option>
                {state.sections.map((s) => <option key={s.id} value={s.id}>{s.kind === 'business' ? t('business') : s.title}</option>)}
              </Pick>
            </Field>
          )}
          {more ? (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('moreChecks')}</legend>
                {checks.map((c, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <Pick aria-label={t('check')} className="h-10 min-w-0 flex-[1_1_12rem]" value={c.type} onChange={(e) => setCheck(i, { type: e.target.value as ExtraCheck, value: '' })}>
                      {(Object.keys(EXTRA_CHECKS) as ExtraCheck[]).map((x) => <option key={x} value={x}>{t(`extra.${x}`)}</option>)}
                    </Pick>
                    {EXTRA_CHECKS[c.type] === 'none' ? null : (
                      <Input aria-label={t('checkValue')} required className="h-10 flex-[1_1_10rem]" maxLength={500} placeholder={EXTRA_CHECKS[c.type] === 'words' ? t('wordsHint') : undefined}
                        {...(EXTRA_CHECKS[c.type] === 'number' && { type: 'number', min: 0, step: 'any' })} value={c.value} onChange={(e) => setCheck(i, { value: e.target.value })} />
                    )}
                    <Button type="button" variant="ghost" size="icon" aria-label={t('removeCheck')} onClick={() => setChecks(checks.filter((_, at) => at !== i))}><X /></Button>
                  </div>
                ))}
                {checks.length < 10 ? <Button type="button" variant="outline" onClick={() => setChecks([...checks, { type: 'contains_all', value: '' }])}><Plus />{t('addCheck')}</Button> : null}
              </fieldset>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('before')}</legend>
                <p className="text-xs text-muted-foreground">{t('beforeHint')}</p>
                {before.map((m, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Pick aria-label={t('whoWrote')} className="h-10 w-32 shrink-0" value={m.role} onChange={(e) => setBefore(before.map((x, at) => (at === i ? { ...x, role: e.target.value as 'user' | 'assistant' } : x)))}>
                      <option value="user">{t('customer')}</option>
                      <option value="assistant">{t('agent')}</option>
                    </Pick>
                    <Input aria-label={t('message')} className="h-10" maxLength={1000} value={m.content} onChange={(e) => setBefore(before.map((x, at) => (at === i ? { ...x, content: e.target.value } : x)))} />
                    <Button type="button" variant="ghost" size="icon" aria-label={t('removeMessage')} onClick={() => setBefore(before.filter((_, at) => at !== i))}><X /></Button>
                  </div>
                ))}
                {before.length < 20 ? <Button type="button" variant="outline" onClick={() => setBefore([...before, { role: before.at(-1)?.role === 'user' ? 'assistant' : 'user', content: '' }])}><Plus />{t('addMessage')}</Button> : null}
              </fieldset>
              <Field id="q-weight" label={t('weight')}>
                <Pick id="q-weight" className="h-10 w-full" value={weight} onChange={(e) => setWeight(Number(e.target.value))}>
                  {[1, 2, 3].map((n) => <option key={n} value={n}>{t(`weights.w${n as 1 | 2 | 3}`)}</option>)}
                </Pick>
              </Field>
            </>
          ) : <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setMore(true)}>{t('moreOptions')}</button>}
          <DialogFooter>
            {q ? <Button type="button" variant="destructive" className="sm:mr-auto" disabled={busy} onClick={() => void remove()}>{t('remove')}</Button> : null}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
