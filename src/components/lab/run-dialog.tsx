'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { api, errorText } from '@/components/agents/setup/shared';
import { useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { rupees } from '@/lib/billing/spend';
import type { LabState } from '@/lib/lab/state';
import type { LabCost } from '@/lib/lab/run';
import { LANGUAGES, type Language } from '@/lib/lab/types';
import { LAB } from './parts';

export function RunDialog({ state, onClose, onStarted }: { state: LabState; onClose: () => void; onStarted: () => void }) {
  const t = useTranslations('Lab');
  const { busy, call } = useCall();
  const [language, setLanguage] = useState<Language>(state.runs[0]?.language ?? 'hinglish');
  const [chosen, setChosen] = useState(state.customers.filter((c) => c.is_on).map((c) => c.id));
  const [guess, setGuess] = useState<{ cost: LabCost } | { error: string } | null>(null);

  const asked = JSON.stringify({ language, customers: chosen });
  const none = chosen.length === 0;
  useEffect(() => {
    if (none) return;
    let gone = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuess(null);
    api<{ cost: LabCost }>(LAB, 'POST', { ...JSON.parse(asked), estimate: true })
      .then((g) => !gone && setGuess(g), (err) => !gone && setGuess({ error: errorText(err, t('failed')) }));
    return () => { gone = true; };
  }, [asked, none, t]);

  const start = async () => {
    if (await call(LAB, 'POST', JSON.parse(asked))) onStarted();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <DialogHeader>
            <DialogTitle>{t('run')}</DialogTitle>
            <DialogDescription>{t(state.has_draft ? 'runDraft' : 'runLive', { name: state.model!.name })}</DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t('language')}</legend>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(LANGUAGES) as Language[]).map((id) => (
                <Button key={id} type="button" size="lg" variant={language === id ? 'default' : 'outline'} aria-pressed={language === id} onClick={() => setLanguage(id)}>{t(`languages.${id}`)}</Button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('tabs.customers')}</legend>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {state.customers.map((c) => (
                <li key={c.id}>
                  <label className="flex cursor-pointer items-center gap-3 p-3 text-sm">
                    <Checkbox checked={chosen.includes(c.id)} onCheckedChange={(on) => setChosen(on ? [...chosen, c.id] : chosen.filter((id) => id !== c.id))} />
                    <span className="min-w-0 wrap-break-word">{c.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div aria-live="polite" className="min-h-16 rounded-lg bg-muted p-3 text-sm">
            {none ? <p>{t('chooseOne')}</p> : !guess ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : 'error' in guess ? <p>{guess.error}</p> : (
              <>
                <p>{t('guess', { count: chosen.length })}</p>
                {guess.cost.bill === null || guess.cost.bill > 0 || guess.cost.own === 0 ? <p className="font-medium">{guess.cost.bill === null ? t('costUnknown') : t('cost', { amount: rupees(guess.cost.bill) })}</p> : null}
                {guess.cost.own === 0 ? null : <p className="font-medium">{guess.cost.own === null ? t('costOwnUnknown') : t('costOwn', { amount: rupees(guess.cost.own) })}</p>}
              </>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy || none || !guess || 'error' in guess}>{busy ? <Loader2 className="animate-spin" /> : null}{t('start')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
