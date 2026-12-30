'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, ExternalLink, Loader2, MessageSquare, TriangleAlert, Upload } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Field } from '@/components/calling/parts';
import { Pick, Pill } from '@/components/drip/parts';
import { useCall, useDate } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { memberName, useMembers } from '@/hooks/use-members';
import { dueOf, owedOf, rupees, toPaise } from '@/lib/store/money';
import { fillText, itemsText } from '@/lib/store/text';
import { billIsOut, type OrderLine, type StoreBill, type StoreDocument, type StoreOrder, type StorePayment, type StoreRefund } from '@/lib/store/types';
import { createClient } from '@/lib/supabase/client';
import { AddressFields, addressText, type TypedAddress } from './address';
import { LinesEditor, linesOf, readLines, SumsList, useItems, type Line } from './lines';
import { MoneyInput, PayPill, STORE, StepPill, typed, type Shop } from './parts';
import { method } from './payments';
import { sendDocument } from './shrink';

type Payment = StorePayment & { refunds: StoreRefund[] };
interface Event { id: number; kind: string; detail: { name?: string; amount?: number; method?: string; problem?: string | null; reason?: string | null; what?: string; from?: number; to?: number; count?: number; source?: string }; actor: string | null; at: string }
interface Full extends StoreOrder { lines: OrderLine[]; documents: (StoreDocument & { position: number })[]; bills: StoreBill[]; payments: Payment[]; events: Event[]; contact: { conversations: { id: string; last_message_at: string | null }[] } | null }
interface Files { files: { id: string; document_id: string; name: string; mime: string }[] | null }

const FULL = '*, lines:store_order_items(*), documents:store_documents(*), bills:store_bills(*), payments:store_payments(*, refunds:store_refunds(*)), events:store_events(*), contact:contacts(conversations(id, last_message_at))';

function Part({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 border-t border-border pt-4">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

export function OrderDialog({ id, shop, onClose, onChanged }: { id: string; shop: Shop; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations('Store.order');
  const ts = useTranslations('Store');
  const date = useDate();
  const { accountId } = useAuth();
  const canEdit = useCan('send-messages');
  const manages = useCan('edit-settings');
  const members = useMembers();
  const { busy, call } = useCall();
  const [order, setOrder] = useState<Full | null>(null);
  const [state, setState] = useState<'wait' | 'failed' | 'gone' | null>('wait');
  const files = useLoad<Files>(`${STORE}/orders/${id}`);
  const [open, setOpen] = useState<'change' | 'address' | 'pay' | 'cancel' | 'note' | null>(null);

  const load = useCallback(async () => {
    if (!accountId || !/^[0-9a-f-]{36}$/.test(id)) return setState('gone');
    const { data, error } = await createClient().from('store_orders').select(FULL).eq('account_id', accountId).eq('id', id)
      .order('id', { referencedTable: 'store_order_items' }).order('position', { referencedTable: 'store_documents' })
      .order('created_at', { referencedTable: 'store_payments' }).order('id', { referencedTable: 'store_events', ascending: false }).maybeSingle();
    setState(error ? 'failed' : data ? null : 'gone');
    if (data) setOrder(data as unknown as Full);
  }, [accountId, id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** One action on this order; true when it worked. */
  const act = async <T extends object>(body: object, done?: string): Promise<T | null> => {
    const result = await call<T>(`${STORE}/orders/${id}`, 'POST', body);
    // Also after an error: a bill may have been paid meanwhile.
    await Promise.all([load(), files.load()]);
    onChanged();
    if (result && done) toast.success(done);
    if (result && 'bill_open' in result && result.bill_open) toast.warning(t('billStays'), { duration: 12_000 });
    return result;
  };
  const step = shop.steps.find((s) => s.id === order?.step_id);
  const chat = [...(order?.contact?.conversations ?? [])].sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))[0];
  const who = (actor: string | null) => memberName(members.find((m) => m.user_id === actor));

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{order ? t('title', { number: order.number }) : t('order')}</DialogTitle>
          <DialogDescription>{order ? t('from', { name: order.customer.name || order.customer.phone || ts('noName'), at: date(order.created_at), source: t(`source.${order.source}`) }) : null}</DialogDescription>
        </DialogHeader>
        {!order ? state === 'gone' ? <p className="text-sm text-muted-foreground">{t('gone')}</p> : <Waiting failed={state === 'failed'} onRetry={() => void load()} /> : (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StepPill order={order} step={step?.name} /><PayPill order={order} />
              {chat ? <Button variant="outline" size="sm" className="ml-auto" nativeButton={false} render={<Link href={`/inbox?c=${chat.id}`} />}><MessageSquare />{t('openChat')}</Button> : null}
            </div>
            {order.problem ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                <TriangleAlert aria-hidden className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <p className="min-w-0 flex-1 basis-48">{t('problem', { problem: order.problem })}</p>
                {canEdit ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void act({ do: 'checked' })}>{t('looksRight')}</Button> : null}
              </div>
            ) : null}
            {canEdit && order.status !== 'cancelled' ? <MoveStep key={order.step_id} order={order} shop={shop} busy={busy} act={act} /> : null}

            <Part title={t('items')} aside={canEdit && order.status === 'open' && order.paid_paise === 0 && open !== 'change' ? <Button variant="ghost" size="sm" onClick={() => setOpen('change')}>{t('change')}</Button> : null}>
              {open === 'change' ? <Change order={order} busy={busy} act={act} onClose={() => setOpen(null)} /> : (
                <>
                  <ul className="space-y-1">
                    {order.lines.map((l, i) => <li key={i} className="flex justify-between gap-4"><span>{itemsText([l])}</span><span className="tabular-nums">{rupees(l.total_paise)}</span></li>)}
                  </ul>
                  <SumsList sums={order} />
                </>
              )}
            </Part>

            {order.kind === 'product' ? (
              <Part title={t('address')} aside={canEdit && order.status === 'open' && open !== 'address' ? <Button variant="ghost" size="sm" onClick={() => setOpen('address')}>{t(order.address ? 'change' : 'typeIt')}</Button> : null}>
                {open === 'address' ? <AddressForm order={order} busy={busy} act={act} onClose={() => setOpen(null)} />
                  : order.address ? <p className="whitespace-pre-line text-muted-foreground">{addressText(order.address)}</p> : (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="flex-1 text-muted-foreground">{t(order.address_wamid ? 'addressAsked' : 'noAddress')}</p>
                      {canEdit && order.status === 'open' ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void act({ do: 'ask_address' }, t('askedAddress'))}>{t('askAddress')}</Button> : null}
                    </div>
                  )}
              </Part>
            ) : null}

            {order.total_paise > 0 || order.payments.length > 0 ? <Money order={order} shop={shop} canEdit={canEdit} manages={manages} busy={busy} act={act} open={open === 'pay'} onOpen={(on) => setOpen(on ? 'pay' : null)} /> : null}

            {order.documents.length > 0 || (shop.settings.documents_on && order.kind === 'service') ? <Documents order={order} files={files.data?.files ?? null} canEdit={canEdit} busy={busy} act={act} call={call} reload={() => Promise.all([load(), files.load()]).then(onChanged)} /> : null}

            <Part title={t('note')} aside={canEdit && open !== 'note' ? <Button variant="ghost" size="sm" onClick={() => setOpen('note')}>{t(order.note ? 'change' : 'addNote')}</Button> : null}>
              {open === 'note' ? <NoteForm note={order.note} busy={busy} onClose={() => setOpen(null)} onSave={(note) => act({ do: 'note', note })} /> : <p className="whitespace-pre-line text-muted-foreground">{order.note || t('noNote')}</p>}
            </Part>

            <details className="border-t border-border pt-4">
              <summary className="cursor-pointer text-sm font-semibold">{t('history')}</summary>
              <ol className="mt-3 space-y-2">
                {order.events.map((e) => (
                  <li key={e.id} className="flex gap-3 text-[13px]">
                    <span className="w-32 shrink-0 text-muted-foreground">{date(e.at)}</span>
                    <span className="min-w-0">{told(t, ts, e)}{who(e.actor) ? <span className="text-muted-foreground"> {t('by', { name: who(e.actor) })}</span> : null}</span>
                  </li>
                ))}
              </ol>
            </details>
            {canEdit && order.status !== 'cancelled' ? open === 'cancel' ? <Cancel order={order} busy={busy} act={act} onClose={() => setOpen(null)} />
              : <div className="border-t border-border pt-4"><Button variant="destructive" onClick={() => setOpen('cancel')}>{t('cancelOrder')}</Button></div> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type T = ReturnType<typeof useTranslations<'Store.order'>>;
type Act = <R extends object>(body: object, done?: string) => Promise<R | null>;

function told(t: T, ts: Parameters<typeof method>[0], e: Event): string {
  const d = e.detail;
  const key = `events.${e.kind as 'made'}` as const;
  if (!t.has(key)) return e.kind;
  return t(key, {
    name: d.name ?? '', amount: d.amount == null ? '' : rupees(d.amount), method: d.method ? method(ts, d.method) : '', problem: d.problem ?? '', reason: d.reason ?? '',
    what: d.what && t.has(`what.${d.what as 'step'}`) ? t(`what.${d.what as 'step'}`) : '', to: d.to == null ? '' : rupees(d.to), count: d.count ?? 0, source: d.source && t.has(`source.${d.source as 'team'}`) ? t(`source.${d.source as 'team'}`) : '',
  }).replace(/[:\s]+$/, '');
}

function MoveStep({ order, shop, busy, act }: { order: Full; shop: Shop; busy: boolean; act: Act }) {
  const t = useTranslations('Store.order');
  const steps = shop.steps.filter((s) => s.kind === order.kind);
  const now = steps.findIndex((s) => s.id === order.step_id);
  const [to, setTo] = useState(steps[Math.min(now + 1, steps.length - 1)]?.id ?? '');
  const [tell, setTell] = useState(true);
  const step = steps.find((s) => s.id === to);
  const says = step?.message_on && step.message ? fillText(step.message, {
    name: order.customer.name?.split(' ')[0] || 'there', number: order.number, items: itemsText(order.lines), total: rupees(order.total_paise),
    link: t('theLink'), documents: order.documents.filter((d) => d.status === 'missing' || d.status === 'again').map((d) => d.name).join(', '),
  }) : null;
  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="order-step" className="text-sm font-medium">{t('moveTo')}</label>
        <Pick id="order-step" className="h-10 min-w-40 flex-1" value={to} onChange={(e) => setTo(e.target.value)}>
          {steps.map((s) => <option key={s.id} value={s.id} disabled={s.id === order.step_id}>{s.name}</option>)}
        </Pick>
        <Button size="lg" disabled={busy || !step || to === order.step_id} onClick={() => void act({ do: 'move', step_id: to, tell }, t('moved', { step: step?.name ?? '' }))}>{busy ? <Loader2 className="animate-spin" /> : null}{t('move')}</Button>
      </div>
      {to === order.step_id ? null : says ? (
        <label className="flex items-start gap-2.5">
          <Checkbox className="mt-0.5" checked={tell} onCheckedChange={(on) => setTell(on === true)} />
          <span><span className="block">{t('tell')}</span><span className="block whitespace-pre-line text-muted-foreground">{says}</span></span>
        </label>
      ) : <p className="text-muted-foreground">{t('silent')}</p>}
    </div>
  );
}

function Change({ order, busy, act, onClose }: { order: Full; busy: boolean; act: Act; onClose: () => void }) {
  const { accountId } = useAuth();
  const items = useItems(accountId);
  return items ? <ChangeForm order={order} items={items} busy={busy} act={act} onClose={onClose} /> : <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />;
}

function ChangeForm({ order, items, busy, act, onClose }: { order: Full; items: NonNullable<ReturnType<typeof useItems>>; busy: boolean; act: Act; onClose: () => void }) {
  const t = useTranslations('Store.form');
  const [lines, setLines] = useState<Line[]>(() => linesOf(order.lines, items));
  const [discount, setDiscount] = useState(order.discount_paise ? typed(order.discount_paise) : '');
  const [delivery, setDelivery] = useState(order.delivery_paise ? typed(order.delivery_paise) : '');
  const read = readLines(lines, items, toPaise(delivery || 0), toPaise(discount || 0));
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (read) void act({ do: 'change', lines: read.wanted, discount_paise: read.sums.discount_paise, delivery_paise: read.sums.delivery_paise }, t('changed')).then((ok) => ok && onClose());
    }}>
      <LinesEditor plain lines={lines} items={items} onChange={setLines} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="change-discount" label={t('discount')}><MoneyInput id="change-discount" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
        <Field id="change-delivery" label={t('delivery')}><MoneyInput id="change-delivery" value={delivery} onChange={(e) => setDelivery(e.target.value)} /></Field>
      </div>
      {read ? <SumsList sums={read.sums} /> : null}
      {billIsOut(order.bill_status) ? <p className="text-muted-foreground">{t('billGoes')}</p> : null}
      <Buttons busy={busy} disabled={!read} label={t('save')} onClose={onClose} />
    </form>
  );
}

function Buttons({ busy, disabled, label, danger, onClose }: { busy: boolean; disabled?: boolean; label: string; danger?: boolean; onClose: () => void }) {
  const t = useTranslations('Store.form');
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
      <Button type="submit" variant={danger ? 'destructive' : 'default'} disabled={busy || disabled}>{busy ? <Loader2 className="animate-spin" /> : null}{label}</Button>
    </div>
  );
}

function AddressForm({ order, busy, act, onClose }: { order: Full; busy: boolean; act: Act; onClose: () => void }) {
  const t = useTranslations('Store.form');
  const [address, setAddress] = useState<TypedAddress>(order.address ?? { name: order.customer.name ?? '', phone: order.customer.phone ?? '' });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act({ do: 'address', address }, t('changed')).then((ok) => ok && onClose()); }}>
      <AddressFields value={address} onChange={setAddress} />
      {billIsOut(order.bill_status) ? <p className="text-muted-foreground">{t('billGoes')}</p> : null}
      <Buttons busy={busy} label={t('save')} onClose={onClose} />
    </form>
  );
}

function NoteForm({ note, busy, onSave, onClose }: { note: string; busy: boolean; onSave: (note: string) => Promise<object | null>; onClose: () => void }) {
  const t = useTranslations('Store.form');
  const [text, setText] = useState(note);
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void onSave(text).then((ok) => ok && onClose()); }}>
      <Textarea aria-label={t('note')} rows={3} maxLength={1000} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <Buttons busy={busy} label={t('save')} onClose={onClose} />
    </form>
  );
}

function Cancel({ order, busy, act, onClose }: { order: Full; busy: boolean; act: Act; onClose: () => void }) {
  const t = useTranslations('Store.order');
  const [tell, setTell] = useState(true);
  return (
    <form className="space-y-3 border-t border-border pt-4" onSubmit={(e) => { e.preventDefault(); void act({ do: 'cancel', tell }, t('cancelledNow')).then((ok) => ok && onClose()); }}>
      <p className="font-medium">{t('cancelAsk', { number: order.number })}</p>
      {order.paid_paise - order.refunded_paise > 0 ? <p className="text-muted-foreground">{t('cancelPaid', { amount: rupees(order.paid_paise - order.refunded_paise) })}</p> : null}
      <label className="flex items-center gap-2.5"><Checkbox checked={tell} onCheckedChange={(on) => setTell(on === true)} />{t('tell')}</label>
      <Buttons busy={busy} danger label={t('cancelOrder')} onClose={onClose} />
    </form>
  );
}

const METHODS = ['cash', 'upi', 'bank', 'card', 'other'] as const;

function Money({ order, shop, canEdit, manages, busy, act, open, onOpen }: { order: Full; shop: Shop; canEdit: boolean; manages: boolean; busy: boolean; act: Act; open: boolean; onOpen: (open: boolean) => void }) {
  const t = useTranslations('Store.order');
  const ts = useTranslations('Store');
  const date = useDate();
  const due = dueOf(order);
  const owed = owedOf(order);
  const bill = order.bills.find((b) => billIsOut(b.status));
  const failed = !bill && order.bill_status === 'failed' ? [...order.bills].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : null;
  const [refunding, setRefunding] = useState<string | null>(null);
  return (
    <Part title={t('payment')} aside={canEdit && order.status !== 'cancelled' && due > 0 && !open ? <Button variant="ghost" size="sm" onClick={() => onOpen(true)}>{t('writePayment')}</Button> : null}>
      {due > 0 || owed > 0 || order.refund_failed ? (
        <p>{due > 0 ? t('due', { amount: rupees(due) }) : order.refund_failed && owed === 0 ? t('refundFailed') : t('owed', { amount: rupees(owed) })}</p>
      ) : null}
      {bill ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p>{t(`bill.${bill.status as 'open'}`, { amount: rupees(bill.amount_paise), at: date(bill.expires_at) })}</p>
          {bill.problem ? <p className="text-muted-foreground">{t('billProblem', { problem: bill.problem })}</p> : null}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void act({ do: 'check_bill' }, t('checkedBill'))}>{t('checkBill')}</Button>
              <Button variant="outline" size="sm" disabled={busy || bill.status !== 'open'} onClick={() => void act({ do: 'cancel_bill' }, t('billCancelled'))}>{t('cancelBill')}</Button>
            </div>
          ) : null}
        </div>
      ) : due > 0 && canEdit && order.status !== 'cancelled' ? (
        <div className="space-y-2">
          {failed ? <p className="text-amber-700 dark:text-amber-300">{t('billFailed', { problem: failed.problem ?? '' })}</p> : null}
          {shop.settings.payment_on ? <Button disabled={busy} onClick={() => void act({ do: 'bill' }, t('billSent'))}>{busy ? <Loader2 className="animate-spin" /> : null}{t('sendBill', { amount: rupees(due) })}</Button>
            : <p className="text-muted-foreground">{t('payOff')}</p>}
        </div>
      ) : null}
      {open ? <WritePayment due={due} busy={busy} act={act} onClose={() => onOpen(false)} /> : null}
      {order.payments.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {order.payments.map((p) => {
            const back = p.refunds.filter((r) => r.status !== 'closed');
            const left = p.amount_paise - back.filter((r) => r.status !== 'failed').reduce((sum, r) => sum + r.amount_paise, 0);
            return (
              <li key={p.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium tabular-nums">{rupees(p.amount_paise)}</span>
                  <span className="min-w-0 flex-1 text-muted-foreground">{method(ts, p.method)}, {date(p.created_at)}{p.note ? `, ${p.note}` : ''}</span>
                  {manages && left > 0 && refunding !== p.id ? <Button variant="outline" size="sm" onClick={() => setRefunding(p.id)}>{t('refund')}</Button> : null}
                  {manages && !p.bill_id && p.refunds.length === 0 ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => window.confirm(t('undoAsk')) && void act({ do: 'undo_payment', payment_id: p.id })}>{t('undo')}</Button> : null}
                </div>
                {back.map((r) => (
                  <p key={r.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    <Pill tone={r.status === 'done' ? 'plain' : 'todo'}>{ts(`refund.${r.status as 'done'}`)}</Pill>{rupees(r.amount_paise)}, {t(r.by_hand ? 'byHand' : 'byRazorpay')}{r.problem ? `. ${r.problem}` : ''}
                  </p>
                ))}
                {refunding === p.id ? <Refund payment={p} left={left} suggest={owed > 0 ? Math.min(owed, left) : left} busy={busy} act={act} onClose={() => setRefunding(null)} /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </Part>
  );
}

function WritePayment({ due, busy, act, onClose }: { due: number; busy: boolean; act: Act; onClose: () => void }) {
  const t = useTranslations('Store.order');
  const ts = useTranslations('Store');
  const [amount, setAmount] = useState(due ? typed(due) : '');
  const [how, setHow] = useState<string>('cash');
  const [note, setNote] = useState('');
  const [tell, setTell] = useState(true);
  const paise = toPaise(amount);
  return (
    <form className="space-y-3 rounded-lg border border-border p-3" onSubmit={(e) => {
      e.preventDefault();
      void act({ do: 'payment', amount_paise: paise, method: how, note, tell }, t('paymentWritten')).then((ok) => ok && onClose());
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="pay-amount" label={t('amount')}><MoneyInput id="pay-amount" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field id="pay-how" label={t('how')}><Pick id="pay-how" className="h-10 w-full" value={how} onChange={(e) => setHow(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{ts(`methods.${m}`)}</option>)}</Pick></Field>
      </div>
      <Field id="pay-note" label={t('payNote')}><Input id="pay-note" className="h-10" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <label className="flex items-center gap-2.5"><Checkbox checked={tell} onCheckedChange={(on) => setTell(on === true)} />{t('tellPaid')}</label>
      <Buttons busy={busy} disabled={!paise} label={t('savePayment')} onClose={onClose} />
    </form>
  );
}

function Refund({ payment, left, suggest, busy, act, onClose }: { payment: Payment; left: number; suggest: number; busy: boolean; act: Act; onClose: () => void }) {
  const t = useTranslations('Store.order');
  const [amount, setAmount] = useState(typed(suggest));
  const [byHand, setByHand] = useState(!payment.bill_id);
  const paise = toPaise(amount);
  const right = paise !== null && paise > 0 && paise <= left;
  return (
    <form className="space-y-3 rounded-lg bg-muted/40 p-3" onSubmit={(e) => {
      e.preventDefault();
      if (!right || !window.confirm(t(byHand ? 'refundAskHand' : 'refundAsk', { amount: rupees(paise) }))) return;
      void act<{ status: string }>({ do: 'refund', payment_id: payment.id, amount_paise: paise, by_hand: byHand }).then((ok) => {
        if (!ok) return;
        if (ok.status === 'failed') toast.error(t('refundFailed'));
        else toast.success(t(ok.status === 'done' ? 'refundDone' : 'refundStarted'));
        onClose();
      });
    }}>
      <Field id="refund-amount" label={t('refundAmount', { max: rupees(left) })}><MoneyInput id="refund-amount" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      {payment.bill_id ? <label className="flex items-start gap-2.5"><Checkbox className="mt-0.5" checked={byHand} onCheckedChange={(on) => setByHand(on === true)} />{t('refundByHand')}</label> : <p className="text-muted-foreground">{t('refundHandOnly')}</p>}
      <Buttons busy={busy} disabled={!right} danger label={t('refundNow')} onClose={onClose} />
    </form>
  );
}

function Documents({ order, files, canEdit, busy, act, call, reload }: {
  order: Full; files: Files['files']; canEdit: boolean; busy: boolean; act: Act; call: ReturnType<typeof useCall>['call']; reload: () => Promise<void>;
}) {
  const t = useTranslations('Store.docs');
  const [adding, setAdding] = useState('');
  const [again, setAgain] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [fromChat, setFromChat] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef('');
  const mayOpen = files !== null;
  const due = order.documents.filter((d) => d.status === 'missing' || d.status === 'again').length;
  const live = order.status === 'open';
  const wait = busy || sending;

  const check = async (id: string, ok: boolean) => {
    if (!(await call(`${STORE}/documents/${id}`, 'POST', { ok, reason: ok ? undefined : reason }))) return;
    setAgain(null);
    setReason('');
    toast.success(t(ok ? 'markedOk' : 'markedAgain'));
    await reload();
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setSending(true);
    const problem = await sendDocument(`${STORE}/documents/${target.current}?`, file);
    setSending(false);
    if (problem !== null) toast.error(problem || t('uploadFailed'));
    else toast.success(t('uploaded'));
    await reload();
  };
  const share = async () => {
    const got = await act<{ url: string }>({ do: 'document_link' });
    if (!got) return;
    setLink(got.url);
    await navigator.clipboard.writeText(got.url).then(() => toast.success(t('linkCopied')), () => undefined);
  };

  return (
    <Part title={t('title')} aside={due > 0 && canEdit && live ? (
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={wait} onClick={() => void share()}><Copy />{t('copyLink')}</Button>
        <Button variant="outline" size="sm" disabled={wait} onClick={() => void act({ do: 'ask_documents' }, t('asked'))}>{t('remind')}</Button>
      </div>
    ) : null}>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
      {link ? <p className="rounded-lg bg-muted p-2 text-[13px] break-all">{link}<span className="mt-1 block text-muted-foreground">{t('linkHint')}</span></p> : null}
      {order.documents.length === 0 ? <p className="text-muted-foreground">{t('noneNeeded')}</p> : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {order.documents.map((d) => (
            <li key={d.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 basis-32 font-medium">{d.name}</span>
                <Pill tone={d.status === 'ok' ? 'good' : d.status === 'received' ? 'todo' : 'plain'}>{t(`status.${d.status}`)}</Pill>
              </div>
              {d.reason ? <p className="text-muted-foreground">{d.reason}</p> : null}
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {(files ?? []).filter((f) => f.document_id === d.id).map((f, i, all) => (
                  <Button key={f.id} variant="outline" size="sm" nativeButton={false} render={<a href={`${STORE}/files/${f.id}`} target="_blank" rel="noreferrer" />}><ExternalLink />{all.length > 1 ? t('openNumber', { number: i + 1 }) : t('open')}</Button>
                ))}
                {mayOpen && canEdit && live && d.status === 'received' ? <Button size="sm" disabled={wait} onClick={() => void check(d.id, true)}>{t('ok')}</Button> : null}
                {mayOpen && canEdit && live && (d.status === 'received' || d.status === 'ok') && again !== d.id ? <Button variant="ghost" size="sm" onClick={() => setAgain(d.id)}>{t('again')}</Button> : null}
                {mayOpen && canEdit && live && d.status !== 'ok' ? (
                  <>
                    <Button variant="ghost" size="sm" disabled={wait} onClick={() => { target.current = d.id; input.current?.click(); }}><Upload />{t('upload')}</Button>
                    {order.contact_id ? <Button variant="ghost" size="sm" aria-expanded={fromChat === d.id} onClick={() => setFromChat(fromChat === d.id ? null : d.id)}>{t('fromChat')}</Button> : null}
                  </>
                ) : null}
                {mayOpen && canEdit && live && d.status === 'missing' ? <Button variant="ghost" size="sm" disabled={wait} onClick={() => void act({ do: 'remove_document', document_id: d.id })}>{t('remove')}</Button> : null}
              </div>
              {again === d.id ? (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void check(d.id, false); }}>
                  <Input aria-label={t('reason')} placeholder={t('reason')} className="h-10" maxLength={200} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
                  <p className="text-[13px] text-muted-foreground">{t('againHint')}</p>
                  <Buttons busy={wait} label={t('askAgain')} onClose={() => setAgain(null)} />
                </form>
              ) : null}
              {fromChat === d.id && order.contact_id ? <ChatFiles contactId={order.contact_id} busy={wait} onPick={(message_id) => void act({ do: 'chat_file', document_id: d.id, message_id }, t('uploaded')).then((ok) => ok && setFromChat(null))} /> : null}
            </li>
          ))}
        </ul>
      )}
      {files === null && order.documents.some((d) => d.status === 'received' || d.status === 'ok') ? <p className="text-muted-foreground">{t('notYours')}</p> : null}
      {canEdit && live ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act({ do: 'add_document', name: adding }).then((ok) => ok && setAdding('')); }}>
          <Input aria-label={t('addName')} placeholder={t('addName')} className="h-10" maxLength={60} value={adding} onChange={(e) => setAdding(e.target.value)} />
          <Button type="submit" variant="outline" className="h-10" disabled={wait || !adding.trim()}>{t('add')}</Button>
        </form>
      ) : null}
      {files && files.length > 0 && canEdit ? <Button variant="ghost" size="sm" disabled={wait} onClick={() => window.confirm(t('deleteAsk')) && void act({ do: 'delete_files' }, t('deleted'))}>{t('deleteFiles')}</Button> : null}
    </Part>
  );
}

/** The photos and files the customer sent in the chat, newest first. */
function ChatFiles({ contactId, busy, onPick }: { contactId: string; busy: boolean; onPick: (messageId: string) => void }) {
  const t = useTranslations('Store.docs');
  const date = useDate();
  const db = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<{ id: string; content_type: string; content_text: string | null; media_url: string; created_at: string }[] | null>(null);
  useEffect(() => {
    let here = true;
    void db.from('messages').select('id, content_type, content_text, media_url, created_at, conversation:conversations!inner(contact_id)')
      .eq('conversation.contact_id', contactId).eq('sender_type', 'customer').in('content_type', ['image', 'document']).not('media_url', 'is', null)
      .order('created_at', { ascending: false }).limit(12).then(({ data }) => here && setRows((data ?? []) as unknown as NonNullable<typeof rows>));
    return () => {
      here = false;
    };
  }, [db, contactId]);
  if (!rows) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  if (!rows.length) return <p className="text-muted-foreground">{t('chatNone')}</p>;
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted-foreground">{t('chatHint')}</p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((m) => (
          <li key={m.id} className="flex items-center gap-3 p-2">
            <a href={m.media_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">{m.content_text || t(m.content_type === 'image' ? 'photo' : 'file')}<span className="ml-2 text-muted-foreground">{date(m.created_at)}</span></a>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onPick(m.id)}>{t('use')}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
