'use client';

import { useTranslations } from 'next-intl';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { Feature } from '@/lib/features/registry';

export type Use = Partial<Record<Feature, { on?: number; people?: number }>>;

/** What runs now and would stop. Null: closed. */
export function StopDialog({ use, onStop, onClose }: { use: Use | null; onStop: () => void; onClose: () => void }) {
  const t = useTranslations('Agency.setup');
  const tFeatures = useTranslations('Features.names');
  return (
    <AlertDialog open={!!use} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('stopTitle')}</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <ul className="space-y-1">
              {(Object.entries(use ?? {}) as [Feature, NonNullable<Use[Feature]>][]).map(([feature, { on, people }]) => (
                <li key={feature}>
                  <b className="font-medium text-foreground">{tFeatures(feature)}</b>:{' '}
                  {[on ? t('useOn', { count: on }) : null, people ? t('usePeople', { count: people }) : null].filter(Boolean).join(', ')}
                </li>
              ))}
            </ul>
            <p className="mt-3">{t('stopText')}</p>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onStop}>{t('stop')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
