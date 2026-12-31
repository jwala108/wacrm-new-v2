'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRight, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { KnowledgeQuestion, KnowledgeSection } from '@/lib/ai/sections';
import {
  MAX_ANSWER,
  MAX_QUESTION,
  MAX_SECTION_CONTENT,
  MAX_SECTION_TITLE,
} from '@/lib/ai/section-limits';
import { cn } from '@/lib/utils';

import { DraftBar } from './draft-bar';
import { NewServiceForm } from './new-service-form';
import {
  Box,
  BoxHead,
  PanelFrame,
  api,
  errorText,
  type PanelProps,
} from './shared';

/** How long a deleted section can be brought back before it is gone. */
const UNDO_MS = 8_000;

/** Shown until the business section is saved for the first time. */
const EMPTY_BUSINESS: KnowledgeSection = {
  id: 'business',
  kind: 'business',
  title: '',
  content: '',
  is_active: true,
  questions: [],
};

export function KnowledgePanel({ data, canEdit, onBack, reload, onExam }: PanelProps) {
  const t = useTranslations('Agents.setup');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<KnowledgeSection | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});

  const business =
    data.sections.find((s) => s.kind === 'business') ?? EMPTY_BUSINESS;
  const services = data.sections.filter(
    (s) => s.kind === 'service' && s.id !== removing?.id
  );
  // Open where there is something to answer, else the only service there is.
  const [openId, setOpenId] = useState<string | null>(() => {
    const waiting = [business, ...services].find(
      (s) => s.is_active && s.questions.some((q) => !q.answer)
    );
    return (
      (waiting ?? (services.length === 1 ? services[0] : null))?.id ?? null
    );
  });

  // Deleting is delayed so it can be undone. The latest one is kept in a
  // ref, so leaving the screen finishes the job instead of losing it.
  const pending = useRef<{
    id: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const finishRemoval = useCallback(async () => {
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    clearTimeout(job.timer);
    try {
      await api(`/api/ai/knowledge/${job.id}`, 'DELETE');
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    }
    await reload();
    setRemoving((current) => (current?.id === job.id ? null : current));
  }, [reload, t]);
  const finishRef = useRef(finishRemoval);
  useEffect(() => {
    finishRef.current = finishRemoval;
  }, [finishRemoval]);
  useEffect(() => () => void finishRef.current(), []);

  const remove = async (section: KnowledgeSection) => {
    await finishRemoval();
    setRemoving(section);
    setDirty((d) => ({ ...d, [section.id]: false }));
    pending.current = {
      id: section.id,
      timer: setTimeout(() => void finishRef.current(), UNDO_MS),
    };
  };

  const undo = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    setOpenId(removing?.id ?? null);
    setRemoving(null);
  };

  const leave = () => {
    if (Object.values(dirty).some(Boolean) && !window.confirm(t('unsaved')))
      return;
    onBack();
  };

  return (
    <PanelFrame
      title={t('knowledge.title')}
      description={t('knowledge.description')}
      onBack={leave}
      canEdit={canEdit}
    >
      <DraftBar data={data} canEdit={canEdit} reload={reload} onExam={onExam} />
      {removing && (
        <Box
          tone="attention"
          className="flex items-center justify-between gap-3"
        >
          <p className="text-foreground font-medium" role="status">
            {t('knowledge.deleted', { name: removing.title })}
          </p>
          <Button variant="outline" size="lg" onClick={undo}>
            {t('undo')}
          </Button>
        </Box>
      )}

      {[business, ...services].map((section) => (
        <SectionBox
          // The business section gets its real id with the first save; the
          // key stays the same so what is being typed is kept.
          key={section.kind === 'business' ? 'business' : section.id}
          section={section}
          canEdit={canEdit}
          open={
            openId === section.id ||
            (section.kind === 'business' && openId === EMPTY_BUSINESS.id)
          }
          onToggleOpen={(open) => setOpenId(open ? section.id : null)}
          onDirty={(value) => setDirty((d) => ({ ...d, [section.id]: value }))}
          onRemove={() => void remove(section)}
          reload={reload}
        />
      ))}

      {canEdit &&
        (adding ? (
          <Box tone="active">
            <BoxHead title={t('knowledge.newTitle')} />
            <NewServiceForm
              onCancel={() => setAdding(false)}
              onDone={async (id) => {
                await reload();
                setAdding(false);
                setOpenId(id);
              }}
            />
          </Box>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="border-primary/50 text-primary hover:bg-primary/5 focus-visible:ring-ring flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed p-4 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
          >
            <Plus className="h-4 w-4" /> {t('knowledge.add')}
          </button>
        ))}
    </PanelFrame>
  );
}

function SectionBox({
  section,
  canEdit,
  open,
  onToggleOpen,
  onDirty,
  onRemove,
  reload,
}: {
  section: KnowledgeSection;
  canEdit: boolean;
  open: boolean;
  onToggleOpen: (open: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onRemove: () => void;
  reload: () => Promise<void>;
}) {
  const t = useTranslations('Agents.setup');
  const isBusiness = section.kind === 'business';
  const name = isBusiness ? t('knowledge.business') : section.title;
  const [text, setText] = useState(section.content);
  const [title, setTitle] = useState(section.title);
  const [busy, setBusy] = useState(false);
  const waiting = section.questions.filter((q) => !q.answer);
  const answered = section.questions.filter((q) => q.answer);
  const isChanged = (nextTitle: string, nextText: string) =>
    nextText.trim() !== section.content.trim() ||
    (!isBusiness && nextTitle.trim() !== section.title);
  const changed = isChanged(title, text);
  const url = `/api/ai/knowledge/${isBusiness ? 'business' : section.id}`;

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      await reload();
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const change = isBusiness ? { content: text } : { content: text, title };
    if (await run(() => api(url, 'PATCH', change), t('saved'))) onDirty(false);
  };

  return (
    <Box tone={open ? 'active' : 'plain'} className="p-0 sm:p-0">
      <div className="flex items-center gap-3 p-4 sm:px-5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggleOpen(!open)}
          className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-3 rounded text-left focus-visible:ring-2 focus-visible:outline-none"
        >
          <ChevronRight
            className={cn(
              'text-muted-foreground h-4 w-4 shrink-0 transition-transform',
              open && 'rotate-90'
            )}
          />
          <span className="min-w-0">
            <span className="text-foreground flex flex-wrap items-center gap-2 text-base font-semibold">
              <span className="break-words">{name}</span>
              {section.changed && <Badge variant="outline">{t('draft.changed')}</Badge>}
              {waiting.length > 0 && (
                <Badge
                  variant="outline"
                  className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                >
                  {t('knowledge.newCount', { count: waiting.length })}
                </Badge>
              )}
            </span>
            <span className="text-muted-foreground block">
              {isBusiness
                ? t('knowledge.always')
                : section.is_active
                  ? t('knowledge.on')
                  : t('knowledge.off')}
            </span>
          </span>
        </button>
        {!isBusiness && (
          <Switch
            checked={section.is_active}
            disabled={!canEdit || busy}
            aria-label={t('knowledge.switchLabel', { name })}
            onCheckedChange={(next) =>
              void run(() => api(url, 'PATCH', { is_active: next }))
            }
          />
        )}
      </div>

      {/* Hidden rather than removed, so text that is not saved yet stays. */}
      <div
        hidden={!open}
        className="border-border space-y-6 border-t p-4 sm:p-5"
      >
        {!isBusiness && (
          <div className="space-y-2">
            <Label htmlFor={`title-${section.id}`}>{t('knowledge.name')}</Label>
            <Input
              id={`title-${section.id}`}
              value={title}
              maxLength={MAX_SECTION_TITLE}
              disabled={!canEdit}
              onChange={(e) => {
                setTitle(e.target.value);
                onDirty(isChanged(e.target.value, text));
              }}
              className="h-9"
            />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor={`text-${section.id}`}>
            {isBusiness
              ? t('knowledge.businessLabel')
              : t('knowledge.serviceLabel')}
          </Label>
          <Textarea
            id={`text-${section.id}`}
            value={text}
            rows={10}
            className="min-h-48"
            maxLength={MAX_SECTION_CONTENT}
            disabled={!canEdit}
            onChange={(e) => {
              setText(e.target.value);
              onDirty(isChanged(title, e.target.value));
            }}
            placeholder={
              isBusiness
                ? t('knowledge.businessHint')
                : t('knowledge.serviceHint')
            }
          />
          {canEdit && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">
                {changed ? t('notSaved') : section.content ? t('saved') : ''}
              </span>
              <Button
                size="lg"
                onClick={save}
                disabled={busy || !changed || (!isBusiness && !title.trim())}
              >
                {busy && changed && <Loader2 className="animate-spin" />}{' '}
                {t('save')}
              </Button>
            </div>
          )}
        </div>

        {waiting.length > 0 && (
          <div>
            <BoxHead
              title={t('knowledge.newQuestions')}
              hint={t('knowledge.newQuestionsHint')}
            />
            <ul className="space-y-2">
              {waiting.map((q) => (
                <WaitingQuestion
                  key={q.id}
                  question={q}
                  canEdit={canEdit}
                  onAnswer={(answer) =>
                    run(() =>
                      api(`/api/ai/knowledge/questions/${q.id}`, 'PATCH', {
                        answer,
                      })
                    )
                  }
                  onRemove={() =>
                    run(() =>
                      api(`/api/ai/knowledge/questions/${q.id}`, 'DELETE')
                    )
                  }
                />
              ))}
            </ul>
          </div>
        )}

        <div>
          <BoxHead title={t('knowledge.answers')} />
          <ul className="divide-border border-border divide-y rounded-lg border">
            {answered.map((q) => (
              <AnsweredQuestion
                key={q.id}
                question={q}
                canEdit={canEdit}
                onSave={(change) =>
                  run(
                    () =>
                      api(
                        `/api/ai/knowledge/questions/${q.id}`,
                        'PATCH',
                        change
                      ),
                    t('saved')
                  )
                }
                onRemove={() =>
                  run(() =>
                    api(`/api/ai/knowledge/questions/${q.id}`, 'DELETE')
                  )
                }
              />
            ))}
            {canEdit ? (
              <NewQuestion
                onAdd={(question, answer) =>
                  run(() =>
                    api('/api/ai/knowledge/questions', 'POST', {
                      section_id: isBusiness ? 'business' : section.id,
                      question,
                      answer,
                    })
                  )
                }
              />
            ) : (
              answered.length === 0 && (
                <li className="text-muted-foreground p-3">
                  {t('knowledge.noAnswers')}
                </li>
              )
            )}
          </ul>
        </div>

        {!isBusiness && canEdit && (
          <div className="flex justify-end">
            <Button
              variant="destructive"
              size="lg"
              onClick={onRemove}
              disabled={busy}
            >
              {t('knowledge.delete')}
            </Button>
          </div>
        )}
      </div>
    </Box>
  );
}

function WaitingQuestion({
  question,
  canEdit,
  onAnswer,
  onRemove,
}: {
  question: KnowledgeQuestion;
  canEdit: boolean;
  onAnswer: (answer: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const t = useTranslations('Agents.setup');
  const [answer, setAnswer] = useState('');
  const [saving, setSaving] = useState(false);
  const act = async (work: () => Promise<boolean>) => {
    setSaving(true);
    if (!(await work())) setSaving(false);
  };
  return (
    <li className="space-y-2 rounded-lg border border-amber-500/40 p-3">
      <p className="break-words">
        <span className="text-foreground font-medium">{question.question}</span>{' '}
        <span className="text-muted-foreground">
          {t('knowledge.asked', { count: question.asked_count })}
        </span>
      </p>
      {canEdit && (
        <form
          className="flex flex-wrap gap-2 sm:flex-nowrap"
          onSubmit={(e) => {
            e.preventDefault();
            if (answer.trim()) void act(() => onAnswer(answer));
          }}
        >
          <Input
            value={answer}
            maxLength={MAX_ANSWER}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder={t('knowledge.writeAnswer')}
            aria-label={t('knowledge.answerTo', {
              question: question.question,
            })}
            className="h-9"
          />
          <Button type="submit" size="lg" disabled={saving || !answer.trim()}>
            {t('save')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={saving}
            onClick={() => void act(onRemove)}
          >
            {t('remove')}
          </Button>
        </form>
      )}
    </li>
  );
}

function AnsweredQuestion({
  question,
  canEdit,
  onSave,
  onRemove,
}: {
  question: KnowledgeQuestion;
  canEdit: boolean;
  onSave: (change: { question: string; answer: string }) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const t = useTranslations('Agents.setup');
  const [draft, setDraft] = useState<{
    question: string;
    answer: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  if (!draft) {
    return (
      <li className="flex flex-wrap items-start justify-between gap-3 p-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-foreground font-medium break-words">
            {question.question}
          </p>
          <p className="text-muted-foreground break-words whitespace-pre-wrap">
            {question.answer}
          </p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              aria-label={t('knowledge.editLabel', {
                question: question.question,
              })}
              onClick={() =>
                setDraft({
                  question: question.question,
                  answer: question.answer ?? '',
                })
              }
            >
              {t('edit')}
            </Button>
            <Button
              variant="outline"
              disabled={saving}
              aria-label={t('knowledge.removeLabel', {
                question: question.question,
              })}
              onClick={async () => {
                setSaving(true);
                if (!(await onRemove())) setSaving(false);
              }}
            >
              {t('remove')}
            </Button>
          </div>
        )}
      </li>
    );
  }

  const save = async () => {
    setSaving(true);
    if (await onSave(draft)) setDraft(null);
    setSaving(false);
  };
  return (
    <li className="space-y-3 p-3">
      <div className="space-y-1.5">
        <Label htmlFor={`q-${question.id}`}>{t('knowledge.question')}</Label>
        <Input
          id={`q-${question.id}`}
          value={draft.question}
          maxLength={MAX_QUESTION}
          onChange={(e) => setDraft({ ...draft, question: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`a-${question.id}`}>{t('knowledge.answer')}</Label>
        <Textarea
          id={`a-${question.id}`}
          value={draft.answer}
          rows={3}
          maxLength={MAX_ANSWER}
          onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          onClick={() => setDraft(null)}
          disabled={saving}
        >
          {t('cancel')}
        </Button>
        <Button
          onClick={save}
          disabled={saving || !draft.question.trim() || !draft.answer.trim()}
        >
          {t('saveChanges')}
        </Button>
      </div>
    </li>
  );
}

function NewQuestion({
  onAdd,
}: {
  onAdd: (question: string, answer: string) => Promise<boolean>;
}) {
  const t = useTranslations('Agents.setup');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [saving, setSaving] = useState(false);
  return (
    <li className="p-3">
      <form
        className="flex flex-wrap gap-2 sm:flex-nowrap"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!question.trim() || !answer.trim()) return;
          setSaving(true);
          if (await onAdd(question, answer)) {
            setQuestion('');
            setAnswer('');
          }
          setSaving(false);
        }}
      >
        <Input
          value={question}
          maxLength={MAX_QUESTION}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t('knowledge.question')}
          aria-label={t('knowledge.question')}
          className="h-9"
        />
        <Input
          value={answer}
          maxLength={MAX_ANSWER}
          onChange={(e) => setAnswer(e.target.value)}
          placeholder={t('knowledge.answer')}
          aria-label={t('knowledge.answer')}
          className="h-9"
        />
        <Button
          type="submit"
          variant="outline"
          size="lg"
          disabled={saving || !question.trim() || !answer.trim()}
        >
          {t('knowledge.addAnswer')}
        </Button>
      </form>
    </li>
  );
}
