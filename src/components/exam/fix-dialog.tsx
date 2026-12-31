'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { ExamState } from '@/lib/exam/state';
import type { ExamAnswer } from '@/lib/exam/types';
import { EXAM, useCall } from './parts';

const TALKS = 'talks';

/** Into the draft: a fact goes to the knowledge base, a rule to "How it talks". */
export function FixDialog({ answer, state, onClose, onSaved }: { answer: ExamAnswer; state: ExamState; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const { item } = answer;
  const isFact = !item.attack && (answer.results ?? []).some((r) => !r.ok && r.id === 'right');
  const [text, setText] = useState(answer.fix || (item.attack ? t('neverRule', { rule: item.answer }) : item.answer));
  const [where, setWhere] = useState(isFact ? (state.sections.find((s) => s.id === item.document_id) ?? state.sections[0])?.id ?? TALKS : TALKS);
  // "No, closed on Sunday" means nothing without its question.
  const [asQuestion, setAsQuestion] = useState(isFact);
  const save = async () => {
    const body = where === TALKS ? { text } : { text, section_id: where, ...(asQuestion && { question: item.question }) };
    if (!(await call(`${EXAM}/fix`, 'POST', body))) return;
    toast.success(t('fixed'));
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('fix')}</DialogTitle>
            <DialogDescription>{t('fixText')}</DialogDescription>
          </DialogHeader>
          <Field id="fix-text" label={t('fixAdd')}><Textarea id="fix-text" rows={5} required value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Field id="fix-where" label={t('fixWhere')}>
            <Pick id="fix-where" className="h-10 w-full" value={where} onChange={(e) => setWhere(e.target.value)}>
              <option value={TALKS}>{t('howItTalks')}</option>
              {state.sections.map((s) => <option key={s.id} value={s.id}>{t('knowledgeOf', { name: s.kind === 'business' ? t('business') : s.title })}</option>)}
            </Pick>
          </Field>
          {where !== TALKS ? (
            <label className="flex items-start gap-2.5 text-sm"><Checkbox className="mt-0.5" checked={asQuestion} onCheckedChange={(on) => setAsQuestion(on === true)} />
              <span>{t('asQuestion')}<span className="block text-xs text-muted-foreground">{item.question.slice(0, 200)}</span></span></label>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy || !text.trim()}>{busy ? <Loader2 className="animate-spin" /> : null}{t('addToDraft')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
