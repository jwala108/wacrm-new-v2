'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { Pick } from '@/components/drip/parts';
import { useCall } from '@/components/exam/parts';
import { LeadPick } from '@/components/tasks/lead-pick';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { toPaise } from '@/lib/store/money';
import { AddressFields, type TypedAddress } from './address';
import { LinesEditor, newLines, readLines, SumsList, useItems } from './lines';
import { MoneyInput, STORE, typed, type Shop } from './parts';

export function OrderForm({ shop, contactId, name, onClose, onSaved }: { shop: Shop; contactId?: string; name?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useTranslations('Store.form');
  const { accountId } = useAuth();
  const items = useItems(accountId);
  const { busy, call } = useCall();
  const [lead, setLead] = useState<Parameters<typeof LeadPick>[0]['lead']>(null);
  const [lines, setLines] = useState(newLines);
  const [discount, setDiscount] = useState('');
  const [delivery, setDelivery] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [address, setAddress] = useState<TypedAddress | null>(null);
  const [next, setNext] = useState<'bill' | 'message' | 'none'>(shop.settings.payment_on ? 'bill' : 'message');

  const products = lines.some((l) => items?.find((i) => i.id === l.item)?.kind === 'product');
  const toDeliver = delivery ?? (products ? typed(shop.settings.delivery_paise) : '');
  const read = items ? readLines(lines, items, toPaise(toDeliver || 0), toPaise(discount || 0)) : null;
  const forId = contactId ?? lead?.id;

  const save = async () => {
    if (!read || !forId) return void toast.error(t(forId ? 'notRight' : 'noLead'));
    const made = await call<{ id: string; number: number; went: string | null; problem: string | null }>(`${STORE}/orders`, 'POST', {
      contact_id: forId, lines: read.wanted, discount_paise: read.sums.discount_paise, delivery_paise: read.sums.delivery_paise, note, address, next,
    });
    if (!made) return;
    if (made.problem) toast.warning(t('madeBut', { number: made.number, problem: made.problem }), { duration: 10_000 });
    else if (made.went === 'check') toast.warning(t('went.check', { number: made.number }), { duration: 10_000 });
    else toast.success(t(made.went === 'bill' || made.went === 'address' ? `went.${made.went}` : 'made', { number: made.number }));
    onSaved(made.id);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{name ? t('for', { name }) : t('text')}</DialogDescription>
          </DialogHeader>
          {contactId ? null : <Field id="order-lead" label={t('customer')}><LeadPick id="order-lead" lead={lead} onPick={setLead} /></Field>}
          {!items ? <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /> : items.length === 0 ? <p className="text-sm text-muted-foreground">{t('emptyList')}</p> : <LinesEditor lines={lines} items={items} onChange={setLines} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="order-discount" label={t('discount')}><MoneyInput id="order-discount" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
            {products ? <Field id="order-delivery" label={t('delivery')}><MoneyInput id="order-delivery" value={toDeliver} onChange={(e) => setDelivery(e.target.value)} /></Field> : null}
          </div>
          {products ? address ? (
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-medium">{t('address')}</legend>
              <AddressFields value={address} onChange={setAddress} />
              <Button type="button" variant="ghost" onClick={() => setAddress(null)}>{t('askInChat')}</Button>
            </fieldset>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 basis-48 text-muted-foreground">{t('addressLater')}</span>
              <Button type="button" variant="outline" onClick={() => setAddress({ name: name ?? lead?.name ?? '', phone: lead?.phone ?? '' })}>{t('typeAddress')}</Button>
            </div>
          ) : null}
          <Field id="order-note" label={t('note')} hint={t('noteHint')}><Textarea id="order-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Field id="order-next" label={t('next.label')}>
            <Pick id="order-next" className="h-10 w-full" value={next} onChange={(e) => setNext(e.target.value as typeof next)}>
              {shop.settings.payment_on ? <option value="bill">{t('next.bill')}</option> : null}
              <option value="message">{t('next.message')}</option>
              <option value="none">{t('next.none')}</option>
            </Pick>
          </Field>
          {read ? <SumsList sums={read.sums} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy || !read}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
