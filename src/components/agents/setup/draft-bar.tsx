'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useShows } from '@/hooks/use-view';
import type { GoLive } from '@/lib/exam/golive';

import { Box, api, errorText, type PanelProps } from './shared';

/** While changes wait: customers get them after an exam and "Go live". */
export function DraftBar({ data, canEdit, reload, onExam, unsaved }: Pick<PanelProps, 'data' | 'canEdit' | 'reload'> & { onExam?: () => void; /** Text that is not in the draft yet: no going live without it. */ unsaved?: boolean }) {
  const t = useTranslations('Agents.setup.draft');
  const shows = useShows();
  const [state, setState] = useState<GoLive | null>(null);
  const [busy, setBusy] = useState(false);
  const waits = Boolean(data.config.has_draft);
  useEffect(() => {
    if (!waits || !canEdit) return;
    let gone = false;
    // `data` is new after every save, and with it the text of the draft.
    api<GoLive>('/api/ai/golive').then((s) => !gone && setState(s), () => undefined);
    return () => { gone = true; };
  }, [waits, canEdit, data]);
  if (!waits) return null;

  const run = async (method: 'POST' | 'DELETE', done: string) => {
    if (!window.confirm(t(method === 'POST' ? 'liveConfirm' : 'discardConfirm'))) return;
    setBusy(true);
    try {
      await api('/api/ai/golive', method, method === 'POST' ? {} : undefined);
      await reload();
      toast.success(done);
    } catch (err) {
      toast.error(errorText(err, t('failed')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box tone="attention" className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-[1_1_18rem]">
        <p className="text-foreground font-semibold">{t('title')}</p>
        <p className="text-muted-foreground mt-0.5">{state?.can ? t('ready') : t('text')}</p>
      </div>
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="lg" disabled={busy} onClick={() => void run('DELETE', t('discarded'))}>{t('discard')}</Button>
          {state?.can ? (
            <Button size="lg" disabled={busy || unsaved} onClick={() => void run('POST', t('isLive'))}>{busy ? <Loader2 className="animate-spin" /> : null}{t('goLive')}</Button>
          ) : onExam && shows('ai.exam') ? <Button size="lg" onClick={onExam}>{t('exam')}</Button> : null}
        </div>
      ) : null}
    </Box>
  );
}
