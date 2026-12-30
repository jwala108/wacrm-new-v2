'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import type { ExamProgress } from '@/app/api/ai/exam/runs/[id]/route';
import { Box } from '@/components/agents/setup/shared';
import { Meter } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { useCall } from './parts';

const EVERY_MS = 2_000;

/** What is running now, of Exam or of Lab: both have the same words and the same address for it. */
export function RunProgress({ space, url, onEnd }: { space: 'Exam' | 'Lab'; url: string; onEnd: () => void }) {
  const t = useTranslations(space);
  const { busy, call } = useCall();
  const [now, setNow] = useState<ExamProgress | null>(null);
  const [end] = useState(() => ({ call: onEnd }));
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const res = await fetch(`${url}?progress=1`).catch(() => null);
      const next = res?.ok ? ((await res.json().catch(() => null)) as ExamProgress | null) : null;
      if (gone) return;
      if (next) setNow(next);
      if (next && next.status !== 'running') return end.call();
      timer = setTimeout(() => void ask(), EVERY_MS);
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [url, end]);
  return (
    <Box className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base font-semibold">{t('running')}</p>
        <Button variant="outline" size="lg" disabled={busy} onClick={async () => {
          if (!window.confirm(t('stopConfirm'))) return;
          if (await call(url, 'PATCH', { stop: true })) toast.success(t('stoppedToast'));
        }}>{t('stop')}</Button>
      </div>
      <Meter percent={now?.percent ?? (now?.all ? (now.done / now.all) * 100 : 0)} label={t('running')} />
      <p role="status" className="text-muted-foreground">{now ? `${t('progress', { done: now.done, all: now.all })} ` : ''}{t('leave')}</p>
    </Box>
  );
}
