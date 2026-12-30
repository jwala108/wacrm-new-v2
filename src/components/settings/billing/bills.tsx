'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';

import { useSend } from '@/components/calling/parts';
import { Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { AI_USAGE_MODES } from '@/lib/ai/usage-modes';
import type { Bill } from '@/lib/billing/bills';
import { rupees } from '@/lib/billing/spend';
import { downloadCsv, SpendTable } from './parts';

export function useMonth() {
  const format = useFormatter();
  return (month: string) => format.dateTime(new Date(month), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Monthly AI bills. `pay`: this person pays them online. `mark`: this person got the money. */
export function BillsTable({ bills, pay, mark }: {
  bills: (Bill & { name?: string })[];
  pay?: { url: string; body: (id: string) => unknown };
  mark?: { url: string; load: () => Promise<void> };
}) {
  const t = useTranslations('Billing.bills');
  const month = useMonth();
  const { busy, send } = useSend();
  const [open, setOpen] = useState<(Bill & { name?: string }) | null>(null);
  return (
    <>
      <SpendTable
        head={[t('bill'), t('chatbot'), t('calling'), t('due'), t('state')]}
        empty={t('none')}
        lines={bills.map((b) => ({
          key: b.id,
          name: <button type="button" className="text-left hover:underline" onClick={() => setOpen(b)}>{b.name ? `${b.name}, ${month(b.month)}` : month(b.month)}</button>,
          note: b.credit ? t('credit', { amount: rupees(b.credit) }) : undefined,
          cells: [
            rupees(b.chatbot), rupees(b.calling), rupees(b.due),
            <span key="state" className="inline-flex items-center justify-end gap-2">
              {b.paid_at ? <Pill tone="good">{t('paid')}</Pill> : <Pill tone="todo">{t('open')}</Pill>}
              {!b.paid_at && pay ? (
                <Button size="sm" disabled={busy} aria-label={t('payNamed', { month: month(b.month) })} onClick={async () => {
                  const page = await send(pay.url, pay.body(b.id));
                  if (page?.url) window.location.assign(page.url);
                }}>{t('pay')}</Button>
              ) : null}
              {mark && (!b.paid_at || b.paid_how === 'hand') ? (
                <Button size="sm" variant="outline" disabled={busy} aria-label={t(b.paid_at ? 'notPaidNamed' : 'markNamed', { name: b.name ?? '', month: month(b.month) })} onClick={async () => {
                  if (await send(mark.url, { bill: b.id, paid: !b.paid_at }, 'PUT')) await mark.load();
                }}>{t(b.paid_at ? 'notPaid' : 'mark')}</Button>
              ) : null}
            </span>,
          ],
        }))}
      />
      {open ? <BillDialog bill={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function BillDialog({ bill, onClose }: { bill: Bill & { name?: string }; onClose: () => void }) {
  const t = useTranslations('Billing.bills');
  const tBilling = useTranslations('Billing');
  const tModes = useTranslations('Agents.usage.modes');
  const format = useFormatter();
  const month = useMonth()(bill.month);
  // On an agency's bill a line is a client, not a job.
  const name = (kind: string) => (bill.account_id && tModes.has(`${kind}.name` as 'exam.name') ? tModes(`${kind as (typeof AI_USAGE_MODES)[number]}.name`) : kind);
  const parts = (['ai', 'calling'] as const).map((part) => ({ part, lines: bill.lines.filter((l) => l.part === part) })).filter((p) => p.lines.length);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title', { month })}</DialogTitle>
          <DialogDescription>{bill.name ? `${bill.name}. ` : ''}{t('made', { day: format.dateTime(new Date(bill.created_at), { day: 'numeric', month: 'long', year: 'numeric' }) })}</DialogDescription>
        </DialogHeader>
        {parts.map(({ part, lines }) => (
          <section key={part} className="space-y-2">
            <h3 className="text-sm font-semibold">{t(part === 'ai' ? 'chatbot' : 'calling')}</h3>
            <SpendTable
              head={[t(bill.agency_id ? 'client' : part === 'ai' ? 'job' : 'model'), part === 'ai' ? t('times') : tBilling('calling.minutesLabel'), ...(part === 'ai' ? [tBilling('tokens')] : []), tBilling('cost')]}
              lines={lines.map((l, i) => ({ key: String(i), name: name(l.kind), cells: [format.number(l.count), ...(part === 'ai' ? [format.number(l.tokens)] : []), rupees(l.cost)] }))}
              total={[tBilling('total'), '', ...(part === 'ai' ? [''] : []), rupees(part === 'ai' ? bill.chatbot : bill.calling)]}
            />
          </section>
        ))}
        <dl className="space-y-1 text-sm">
          {bill.credit ? <div className="flex justify-between"><dt>{t('fromBalance')}</dt><dd className="tabular-nums">−{rupees(bill.credit)}</dd></div> : null}
          <div className="flex justify-between text-base font-semibold"><dt>{t('due')}</dt><dd className="tabular-nums">{rupees(bill.due)}</dd></div>
          {bill.paid_at ? <div className="flex justify-between text-muted-foreground"><dt>{t(`how.${bill.paid_how ?? 'hand'}`)}</dt><dd>{format.dateTime(new Date(bill.paid_at), { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div> : null}
        </dl>
        <p className="text-xs text-muted-foreground">{t('note')}</p>
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => downloadCsv(`ai-bill-${bill.month.slice(0, 7)}.csv`, [
            [tBilling('part'), tBilling('name'), tBilling('count'), tBilling('tokens'), `${tBilling('cost')} (INR)`],
            ...bill.lines.map((l) => [t(l.part === 'ai' ? 'chatbot' : 'calling'), name(l.kind), String(l.count), String(l.tokens), l.cost.toFixed(2)]),
          ])}
        >{tBilling('download')}</Button>
      </DialogContent>
    </Dialog>
  );
}
