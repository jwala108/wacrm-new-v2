'use client';

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { api, errorText, type AgentConfig } from '@/components/agents/setup/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { rupees } from '@/lib/billing/spend';
import type { ExamState } from '@/lib/exam/state';
import { MAX_MODELS, type ExamModel } from '@/lib/exam/types';
import { EXAM, useCall } from './parts';

const keyOf = (m: Pick<ExamModel, 'id' | 'model'>) => m.id ?? m.model;

export function RunDialog({ state, onClose, onStarted }: { state: ExamState; onClose: () => void; onStarted: () => void }) {
  const t = useTranslations('Exam');
  const { busy, call } = useCall();
  const [models, setModels] = useState<ExamModel[]>([state.model!]);
  const [withLive, setWithLive] = useState(state.golive.has_draft && Boolean(state.runs.length === 0 || state.runs[0].with_live));
  const [again, setAgain] = useState(false);
  const [guess, setGuess] = useState<{ questions: number; answers: number; cost: number | null } | { error: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [known, setKnown] = useState<string[]>([]);

  // With a key of its own the account compares models of that key.
  useEffect(() => {
    if (!state.own_key) return;
    void api<AgentConfig>('/api/ai/config')
      .then((c) => api<{ models: string[] }>('/api/ai/models', 'POST', { provider: c.provider, base_url: c.base_url }))
      .then((r) => setKnown(r.models), () => undefined);
  }, [state.own_key]);

  const body = { models: models.map(({ id, model }) => (id ? { id } : { model })), with_live: withLive, again };
  const asked = JSON.stringify(body);
  useEffect(() => {
    let gone = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuess(null);
    api<{ questions: number; answers: number; cost: number | null }>(EXAM, 'POST', { ...JSON.parse(asked), estimate: true })
      .then((g) => !gone && setGuess(g), (err) => !gone && setGuess({ error: errorText(err, t('failed')) }));
    return () => { gone = true; };
  }, [asked, t]);

  const flip = (m: ExamModel) =>
    setModels((now) => (now.some((x) => keyOf(x) === keyOf(m)) ? now.filter((x) => keyOf(x) !== keyOf(m)) : [...now, m]));
  const offered: (ExamModel & { about?: string })[] = state.own_key ? models : state.models.map(({ id, name, about }) => ({ id, name, about }));
  // In use, but switched off for new choices.
  if (!state.own_key && !offered.some((m) => keyOf(m) === keyOf(state.model!))) offered.unshift(state.model!);
  const start = async () => {
    if (await call(EXAM, 'POST', body)) onStarted();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <DialogHeader>
            <DialogTitle>{t('run')}</DialogTitle>
            <DialogDescription>{t(state.golive.has_draft ? 'runDraft' : 'runLive')}</DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('whichModels', { max: MAX_MODELS })}</legend>
            {offered.map((m) => {
              const on = models.some((x) => keyOf(x) === keyOf(m));
              return (
                <label key={keyOf(m)} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-data-[checked]:border-primary has-data-[checked]:bg-primary/5">
                  <Checkbox className="mt-0.5" checked={on} disabled={!on && models.length >= MAX_MODELS} onCheckedChange={() => flip(m)} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium break-all">{m.name}{keyOf(m) === keyOf(state.model!) ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t('inUse')}</span> : null}</span>
                    {m.about ? <span className="block text-xs text-muted-foreground">{m.about}</span> : null}
                  </span>
                  {state.own_key && models.length > 1 ? <X aria-hidden className="size-4 text-muted-foreground" /> : null}
                </label>
              );
            })}
            {state.own_key && models.length < MAX_MODELS ? (
              <div className="flex gap-2">
                <Input aria-label={t('otherModel')} placeholder={t('otherModel')} className="h-10" list="exam-models" value={typed} onChange={(e) => setTyped(e.target.value)} />
                <datalist id="exam-models">{known.map((m) => <option key={m} value={m} />)}</datalist>
                <Button type="button" variant="outline" className="h-10" disabled={!typed.trim() || models.some((m) => m.model === typed.trim())} onClick={() => { flip({ model: typed.trim(), name: typed.trim() }); setTyped(''); }}>{t('add')}</Button>
              </div>
            ) : null}
          </fieldset>
          <div className="space-y-3 text-sm">
            {state.golive.has_draft ? (
              <label className="flex items-start gap-2.5"><Checkbox className="mt-0.5" checked={withLive} onCheckedChange={(on) => setWithLive(on === true)} />
                <span>{t('withLive')}<span className="block text-xs text-muted-foreground">{t('withLiveHint')}</span></span></label>
            ) : null}
            <label className="flex items-start gap-2.5"><Checkbox className="mt-0.5" checked={again} onCheckedChange={(on) => setAgain(on === true)} />
              <span>{t('again')}<span className="block text-xs text-muted-foreground">{t('againHint')}</span></span></label>
          </div>
          <div aria-live="polite" className="min-h-16 rounded-lg bg-muted p-3 text-sm">
            {!guess ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : 'error' in guess ? <p>{guess.error}</p> : (
              <>
                <p>{t('guess', { questions: guess.questions, answers: guess.answers })}</p>
                <p className="font-medium">{guess.cost === null ? t('costUnknown') : t(state.own_key ? 'costOwn' : 'cost', { amount: rupees(guess.cost) })}</p>
              </>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy || !models.length || !guess || 'error' in guess}>{busy ? <Loader2 className="animate-spin" /> : null}{t('start')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
