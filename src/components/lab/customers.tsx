'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { Pill } from '@/components/drip/parts';
import { LIST, useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { MAX_OWN, type LabCustomer } from '@/lib/lab/types';
import { LAB } from './parts';

export function Customers({ customers, onChanged }: { customers: LabCustomer[]; onChanged: () => Promise<void> }) {
  const t = useTranslations('Lab');
  const { busy, call } = useCall();
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<LabCustomer | 'new' | null>(null);
  const own = customers.filter((c) => !c.kind).length;
  const write = async () => {
    setWriting(true);
    const written = await call(`${LAB}/customers/write`, 'POST', {});
    setWriting(false);
    if (!written) return;
    toast.success(t('updated'));
    await onChanged();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[55ch] text-sm text-muted-foreground">{t('customersText', { count: own, max: MAX_OWN })}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="lg" disabled={busy} onClick={() => void write()}>{writing ? <Loader2 className="animate-spin" /> : null}{t(writing ? 'writing' : 'update')}</Button>
          <Button size="lg" disabled={own >= MAX_OWN} onClick={() => setEditing('new')}><Plus />{t('addCustomer')}</Button>
        </div>
      </div>
      <ul className={LIST}>
        {customers.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 p-3.5">
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="font-medium wrap-break-word">{c.name}</p>
              <p className="line-clamp-2 text-xs text-muted-foreground wrap-break-word">{c.about}</p>
            </div>
            {c.by_hand ? <Pill>{t(c.kind ? 'changed' : 'yours')}</Pill> : null}
            <div className="flex items-center gap-3">
              <Button variant="outline" aria-label={t('editNamed', { name: c.name })} onClick={() => setEditing(c)}>{t('edit')}</Button>
              <Switch aria-label={t('useNamed', { name: c.name })} disabled={busy} checked={c.is_on}
                onCheckedChange={async (is_on) => { if (await call(`${LAB}/customers/${c.id}`, 'PATCH', { is_on })) await onChanged(); }} />
            </div>
          </li>
        ))}
      </ul>
      {editing ? <CustomerDialog customer={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
    </div>
  );
}

function CustomerDialog({ customer: c, onClose, onSaved }: { customer: LabCustomer | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Lab');
  const { busy, call } = useCall();
  const [name, setName] = useState(c?.name ?? '');
  const [about, setAbout] = useState(c?.about ?? '');
  const [goodEnd, setGoodEnd] = useState(c?.good_end ?? '');
  const [lines, setLines] = useState(c?.lines.join('\n') ?? '');
  const end = async () => {
    onClose();
    await onSaved();
  };
  const save = async () => {
    const body = { name, about, good_end: goodEnd, lines: lines.split('\n') };
    if (!(await (c ? call(`${LAB}/customers/${c.id}`, 'PUT', body) : call(`${LAB}/customers`, 'POST', body)))) return;
    toast.success(t('saved'));
    await end();
  };
  const remove = async () => {
    if (!c || !window.confirm(t('removeConfirm'))) return;
    if (await call(`${LAB}/customers/${c.id}`, 'DELETE')) await end();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t(c ? 'editCustomer' : 'addCustomer')}</DialogTitle>
            <DialogDescription>{t('customerNote')}</DialogDescription>
          </DialogHeader>
          <Field id="lab-name" label={t('name')}><Input id="lab-name" className="h-10" required maxLength={60} placeholder={t('nameExample')} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="lab-about" label={t('about')}><Textarea id="lab-about" required rows={4} maxLength={1000} placeholder={t('aboutExample')} value={about} onChange={(e) => setAbout(e.target.value)} /></Field>
          <Field id="lab-end" label={t('goodEnd')}><Input id="lab-end" className="h-10" maxLength={500} placeholder={t('goodEndExample')} value={goodEnd} onChange={(e) => setGoodEnd(e.target.value)} /></Field>
          <Field id="lab-lines" label={t('lines')} hint={t('linesHint')}><Textarea id="lab-lines" rows={3} maxLength={3000} value={lines} onChange={(e) => setLines(e.target.value)} /></Field>
          <DialogFooter>
            {c && !c.kind ? <Button type="button" variant="destructive" className="sm:mr-auto" disabled={busy} onClick={() => void remove()}>{t('remove')}</Button> : null}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
