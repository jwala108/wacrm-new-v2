'use client';

import { useState } from 'react';
import { Boxes, BriefcaseBusiness, Loader2, Package } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { PageHead } from '@/components/agency/page-parts';
import { useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { StoreKind } from '@/lib/store/types';
import { cn } from '@/lib/utils';
import { STORE } from './parts';

const KINDS = [['services', BriefcaseBusiness], ['products', Package], ['both', Boxes]] as const;

export function Start({ canStart, onStarted }: { canStart: boolean; onStarted: () => Promise<void> }) {
  const t = useTranslations('Store.start');
  const { busy, call } = useCall();
  const [kind, setKind] = useState<StoreKind | null>(null);
  const [rules, setRules] = useState(false);
  return (
    <div className="mx-auto max-w-3xl space-y-6 py-4">
      <PageHead title={t('title')} text={t(canStart ? 'text' : 'askAdmin')} />
      {canStart ? (
        <>
          <div role="radiogroup" aria-label={t('title')} className="grid gap-3 sm:grid-cols-3">
            {KINDS.map(([value, Icon]) => (
              <button
                key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)}
                className={cn('flex flex-col items-start gap-2 rounded-xl border bg-card p-5 text-left transition-colors hover:bg-muted/50', kind === value ? 'border-primary ring-1 ring-primary' : 'border-border')}
              >
                <Icon aria-hidden className="size-6 text-primary" />
                <span className="font-semibold">{t(`kinds.${value}.name`)}</span>
                <span className="text-sm text-muted-foreground">{t(`kinds.${value}.text`)}</span>
              </button>
            ))}
          </div>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox className="mt-0.5" checked={rules} onCheckedChange={(on) => setRules(on === true)} />
            <span className="max-w-[65ch]">{t.rich('rules', {
              link: (words) => <a className="font-medium text-primary hover:underline" href="https://business.whatsapp.com/policy" target="_blank" rel="noreferrer">{words}</a>,
            })}</span>
          </label>
          <Button size="lg" disabled={!kind || !rules || busy} onClick={() => void call(STORE, 'POST', { kind, rules: true }).then((ok) => { if (ok) return onStarted(); })}>
            {busy ? <Loader2 className="animate-spin" /> : null}{t('start')}
          </Button>
        </>
      ) : null}
    </div>
  );
}
