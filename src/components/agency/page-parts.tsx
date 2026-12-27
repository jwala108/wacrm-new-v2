'use client';

import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';

export function PageHead({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-foreground">{title}</h1>
        {text && <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>}
      </div>
      {children}
    </div>
  );
}

/** In place of a page that is still loading, or could not. */
export function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const t = useTranslations('Agency');
  if (!failed) return <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />;
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <p className="text-sm text-status-critical">{t('loadFailed')}</p>
      <Button type="button" variant="outline" onClick={onRetry}>{t('retry')}</Button>
    </div>
  );
}
