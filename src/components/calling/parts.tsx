'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Play, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { postJson } from '@/components/agency/post-json';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

/** How a model sounds. */
export function Listen({ model, name }: { model: string; name: string }) {
  const t = useTranslations('Calling');
  const [playing, setPlaying] = useState(false);
  const sound = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => sound.current?.pause(), []);
  const toggle = () => {
    if (playing) {
      sound.current?.pause();
      return setPlaying(false);
    }
    sound.current ??= new Audio(`/api/calling/sample?model=${model}`);
    sound.current.onended = () => setPlaying(false);
    sound.current.currentTime = 0;
    setPlaying(true);
    sound.current.play().catch(() => {
      setPlaying(false);
      toast.error(t('noSound'));
    });
  };
  return (
    <Button type="button" variant="outline" onClick={toggle} aria-label={t(playing ? 'stopNamed' : 'listenNamed', { name })}>
      {playing ? <Square /> : <Play />}
      {t(playing ? 'stop' : 'listen')}
    </Button>
  );
}

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Sends, tells what went wrong, and says whether it worked. */
export function useSend() {
  const t = useTranslations('Calling');
  const [busy, setBusy] = useState(false);
  const send = async (url: string, body: unknown, method = 'POST') => {
    setBusy(true);
    const { ok, data } = await postJson(url, body, method).catch(() => ({ ok: false, data: {} as { error?: string; url?: string } }));
    setBusy(false);
    if (!ok) toast.error(data.error ?? t('failed'));
    return ok ? (data as { url?: string }) : null;
  };
  return { busy, send };
}
