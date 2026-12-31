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
import { useCall } from './parts';

const TALKS = 'talks';

export interface Fix {
  text: string;
  /** Empty: there is no question to save it under. */
  question: string;
  /** A section of the knowledge base; null for "How it talks". */
  section_id: string | null;
}

/** Into the draft: a fact goes to the knowledge base, a rule to "How it talks". Lab uses it too. */
export function FixDialog({ url, title, fix, sections, onClose, onSaved }: {
  url: string; title?: string; fix: Fix; sections: ExamState['sections']; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const { question } = fix;
  const [text, setText] = useState(fix.text);
  const [where, setWhere] = useState(fix.section_id ?? TALKS);
  // "No, closed on Sunday" means nothing without its question.
  const [asQuestion, setAsQuestion] = useState(Boolean(question && fix.section_id));
  const save = async () => {
    const body = where === TALKS ? { text } : { text, section_id: where, ...(asQuestion && question && { question }) };
    if (!(await call(url, 'POST', body))) return;
    toast.success(t('fixed'));
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{title ?? t('fix')}</DialogTitle>
            <DialogDescription>{t('fixText')}</DialogDescription>
          </DialogHeader>
          <Field id="fix-text" label={t('fixAdd')}><Textarea id="fix-text" rows={5} required value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Field id="fix-where" label={t('fixWhere')}>
            <Pick id="fix-where" className="h-10 w-full" value={where} onChange={(e) => setWhere(e.target.value)}>
              <option value={TALKS}>{t('howItTalks')}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{t('knowledgeOf', { name: s.kind === 'business' ? t('business') : s.title })}</option>)}
            </Pick>
          </Field>
          {where !== TALKS && question ? (
            <label className="flex items-start gap-2.5 text-sm"><Checkbox className="mt-0.5" checked={asQuestion} onCheckedChange={(on) => setAsQuestion(on === true)} />
              <span>{t('asQuestion')}<span className="block text-xs text-muted-foreground">{question.slice(0, 200)}</span></span></label>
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
