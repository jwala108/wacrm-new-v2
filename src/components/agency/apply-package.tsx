'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { postJson } from './post-json';
import { StopDialog, type Use } from './stop-dialog';

/** Gives clients a package: says first what would stop, then does it. */
export function useApplyPackage(onDone: () => void) {
  const t = useTranslations('Agency.packages');
  const [asked, setAsked] = useState<{ packageId: string; accounts: string[]; use: Use } | null>(null);
  const [busy, setBusy] = useState(false);
  const url = '/api/admin/packages/apply';

  const run = async (packageId: string, accounts: string[]) => {
    setAsked(null);
    setBusy(true);
    const { ok, data } = await postJson(url, { packageId, accounts }).catch(() => ({ ok: false, data: {} as Record<string, unknown> }));
    setBusy(false);
    if (!ok) toast.error((data.error as string) ?? t('failed'));
    else if (data.failed) toast.error(t('partly', { done: Number(data.done), failed: Number(data.failed) }));
    else toast.success(t('given', { count: Number(data.done) }));
    onDone();
  };
  const apply = async (packageId: string, accounts: string[]) => {
    setBusy(true);
    const { ok, data } = await postJson(url, { packageId, accounts, check: true }).catch(() => ({ ok: false, data: {} as Record<string, unknown> }));
    setBusy(false);
    if (!ok) toast.error((data.error as string) ?? t('failed'));
    else if (Object.keys(data.use as Use).length) setAsked({ packageId, accounts, use: data.use as Use });
    else await run(packageId, accounts);
  };

  const dialog = <StopDialog use={asked?.use ?? null} onStop={() => asked && void run(asked.packageId, asked.accounts)} onClose={() => setAsked(null)} />;
  return { apply, busy, dialog };
}
