'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, Play, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { postJson } from '@/components/agency/post-json';
import { Chip } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { wholeRupees } from '@/lib/billing/spend';
import { RECHARGE } from '@/lib/calling/calls';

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

/** An amount, then Razorpay's page. */
export function RechargeDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const t = useTranslations('Calling');
  const { busy, send } = useSend();
  const [amount, setAmount] = useState('1000');
  const pay = async () => {
    const answer = await send(url, { amount: Number(amount) });
    if (answer?.url) window.location.assign(answer.url);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void pay(); }}>
          <DialogHeader>
            <DialogTitle>{t('addMoney')}</DialogTitle>
            <DialogDescription>{t('addMoneyText')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            {RECHARGE.usual.map((n) => <Chip key={n} pressed={amount === String(n)} onClick={() => setAmount(String(n))}>{wholeRupees(n)}</Chip>)}
          </div>
          <Field id="recharge" label={t('amount')}>
            <Input id="recharge" className="h-10" type="number" inputMode="numeric" required min={RECHARGE.min} max={RECHARGE.max} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <DialogFooter><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{t('pay')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Money that came another way, written down by hand. */
export function HandMoneyDialog({ url, who, name, onClose, onSaved }: { url: string; who: Record<string, string>; name: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling');
  const { busy, send } = useSend();
  const [amount, setAmount] = useState('');
  const save = async () => {
    if (!(await send(url, { ...who, amount: Number(amount) }))) return;
    toast.success(t('saved'));
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('handTitle', { name })}</DialogTitle>
            <DialogDescription>{t('handText')}</DialogDescription>
          </DialogHeader>
          <Field id="hand" label={t('amount')} hint={t('handMinus')}>
            <Input id="hand" className="h-10" type="number" required min={-500000} max={500000} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <DialogFooter><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{t('addToBalance')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
