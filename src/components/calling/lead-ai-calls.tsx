'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, PhoneCall } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { postJson } from '@/components/agency/post-json';
import { Act, PanelLine, PanelNote, PanelRow } from '@/components/leads/panel-parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { rupees } from '@/lib/billing/spend';
import type { LeadCalls } from '@/lib/calling/calls';

import { CallDetails, CallStatusPill } from './call-details';
import { useSend } from './parts';

/** The AI's calls to one lead, and the button for the next one. Nothing until calling is set up. */
export function LeadAiCalls({ contactId, name, hasPhone, canEdit, version }: { contactId: string; name: string; hasPhone: boolean; canEdit: boolean; version: number }) {
  const t = useTranslations('Calling');
  const format = useFormatter();
  const [data, setData] = useState<LeadCalls | null>(null);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const { busy, send } = useSend();

  const load = useCallback(async () => {
    const res = await fetch(`/api/calling/lead?contact=${contactId}`).catch(() => null);
    if (res?.ok) setData(await res.json());
  }, [contactId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);
  const running = data?.calls[0]?.status === 'calling';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [running, load]);

  if (!data || (!data.calls.length && !(data.ready && hasPhone))) return null;
  const [last] = data.calls;
  const refused = data.mayCall === false;
  const setMay = async (mayCall: boolean) => {
    if (await send('/api/calling/lead', { contactId, mayCall }, 'PUT')) await load();
  };
  const when = (at: string) => format.dateTime(new Date(at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <PanelRow label={t('leadLabel')} data-testid="lead-ai-calls">
      <PanelLine>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {last ? <><CallStatusPill status={last.status} /><span className="text-[13px] text-muted-foreground">{when(last.at)}</span></> : <span className="text-muted-foreground">{t('neverCalled')}</span>}
        </span>
        {canEdit && data.ready && hasPhone && !refused ? (
          <Button size="sm" variant="outline" disabled={running} onClick={() => setAsking(true)}>
            {running ? <Loader2 className="animate-spin" /> : <PhoneCall />}{t(running ? 'status.calling' : 'callNow')}
          </Button>
        ) : null}
      </PanelLine>
      {refused ? <PanelNote className="text-red-700 dark:text-red-400">{t('refused')}</PanelNote> : null}
      {last?.summary && !open ? <PanelNote>{last.summary}</PanelNote> : null}
      <div className="-mt-1 flex gap-4">
        {data.calls.length ? <Act aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? 'hideCalls' : 'showCalls', { count: data.calls.length })}</Act> : null}
        {canEdit && hasPhone ? <Act disabled={busy} onClick={() => void setMay(refused)}>{t(refused ? 'allowAgain' : 'neverCall')}</Act> : null}
      </div>
      {open ? (
        <ul className="space-y-3 pb-3">
          {data.calls.map((c) => (
            <li key={c.id} className="space-y-1.5 border-t border-border pt-3">
              <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"><CallStatusPill status={c.status} />{when(c.at)}{c.minutes ? `, ${t('minutes', { count: c.minutes })}` : ''}</p>
              <CallDetails call={c} />
            </li>
          ))}
        </ul>
      ) : null}
      {asking ? <AskDialog contactId={contactId} name={name} data={data} onClose={() => setAsking(false)} onStarted={load} /> : null}
    </PanelRow>
  );
}

function AskDialog({ contactId, name, data, onClose, onStarted }: { contactId: string; name: string; data: LeadCalls; onClose: () => void; onStarted: () => Promise<void> }) {
  const t = useTranslations('Calling');
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState<{ error?: string; code?: string } | null>(null);
  const [saidYes, setSaidYes] = useState(false);
  const askFirst = stopped?.code === 'ask_first';
  const call = async () => {
    setBusy(true);
    const { ok, data: answer } = await postJson('/api/calling/start', { contactId, saidYes })
      .catch(() => ({ ok: false, data: {} as { error?: string; code?: string } }));
    setBusy(false);
    if (!ok) {
      setStopped({ ...answer, error: answer.error ?? t('failed') });
      return;
    }
    toast.success(t('started', { name }));
    onClose();
    await onStarted();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('askTitle', { name })}</DialogTitle>
          <DialogDescription>{t('askText', { model: data.model ?? '', price: rupees(data.price) })}</DialogDescription>
        </DialogHeader>
        {stopped ? <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{stopped.error}</p> : null}
        {askFirst ? (
          <label className="flex min-h-10 items-center gap-2.5 text-sm">
            <Checkbox checked={saidYes} onCheckedChange={(on) => setSaidYes(on === true)} />
            {t('saidYes')}
          </label>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button disabled={busy || (askFirst && !saidYes)} onClick={() => void call()}>{busy ? <Loader2 className="animate-spin" /> : <PhoneCall />}{t('callNow')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
