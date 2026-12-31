'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import { Waiting } from '@/components/agency/page-parts';
import { LIST, useDate } from '@/components/exam/parts';
import { Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { rupees } from '@/lib/store/money';
import type { StorePayment, StoreRefund } from '@/lib/store/types';
import { createClient } from '@/lib/supabase/client';
import type { Shop } from './parts';

type Order = { id: string; number: number; customer: { name: string | null; phone: string | null } };
interface Row { key: string; at: string; order: Order; amount: number; method: string; refund: StoreRefund['status'] | null }
interface Sums { received: number; due: number; owed: number }

const PAGE = 50;

export function Payments({ version, settings, onOpen, onSettings }: { version: number; settings: Shop['settings']; onOpen: (id: string) => void; onSettings?: () => void }) {
  const t = useTranslations('Store.payments');
  const ts = useTranslations('Store');
  const date = useDate();
  const { accountId } = useAuth();
  const [shown, setShown] = useState(PAGE);
  const [data, setData] = useState<{ rows: Row[]; sums: Sums } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const order = 'order:store_orders!inner(id, number, customer)';
    const [sums, paid, back] = await Promise.all([
      db.rpc('store_money', { p_account: accountId }),
      db.from('store_payments').select(`id, method, amount_paise, created_at, ${order}`).eq('account_id', accountId).order('created_at', { ascending: false }).range(0, shown),
      db.from('store_refunds').select(`id, amount_paise, status, created_at, ${order}`).eq('account_id', accountId).neq('status', 'closed').order('created_at', { ascending: false }).range(0, shown),
    ]);
    setFailed(Boolean(sums.error ?? paid.error ?? back.error));
    if (sums.error || paid.error || back.error) return;
    const rows: Row[] = [
      ...(paid.data as unknown as (StorePayment & { order: Order })[]).map((p) => ({ key: p.id, at: p.created_at, order: p.order, amount: p.amount_paise, method: p.method, refund: null })),
      ...(back.data as unknown as (StoreRefund & { order: Order })[]).map((r) => ({ key: r.id, at: r.created_at, order: r.order, amount: -r.amount_paise, method: '', refund: r.status })),
    ];
    setData({ sums: sums.data as Sums, rows: rows.sort((a, b) => b.at.localeCompare(a.at)) });
  }, [accountId, shown]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);
  if (!data) return <Waiting failed={failed} onRetry={() => void load()} />;
  return (
    <div className="space-y-6">
      {!settings.payment_on || settings.payment_problem ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <p className="min-w-0 flex-[1_1_16rem]">{settings.payment_problem ? t('problem', { status: settings.payment_problem }) : t('off')}</p>
          {onSettings ? <Button variant="outline" onClick={onSettings}>{t('setUp')}</Button> : null}
        </div>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-3">
        {(['received', 'due', 'owed'] as const).map((key) => (
          <div key={key} className="rounded-xl border border-border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{t(key)}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{rupees(data.sums[key])}</dd>
          </div>
        ))}
      </dl>
      {data.rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('none')}</p> : (
        <ul className={LIST}>
          {data.rows.slice(0, shown).map((r) => (
            <li key={r.key}>
              <button type="button" onClick={() => onOpen(r.order.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3.5 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                <span className="min-w-0 flex-[1_1_12rem] truncate font-medium">{r.order.customer.name || r.order.customer.phone || ts('noName')}<span className="ml-2 font-normal text-muted-foreground">#{r.order.number}</span></span>
                {r.refund ? <Pill tone={r.refund === 'done' ? 'plain' : 'todo'}>{ts(`refund.${r.refund}`)}</Pill> : <span className="text-[13px] text-muted-foreground">{method(ts, r.method)}</span>}
                <span className="text-[13px] text-muted-foreground">{date(r.at)}</span>
                <span className="ml-auto w-28 text-right font-medium tabular-nums">{rupees(r.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.rows.length > shown ? <Button variant="outline" onClick={() => setShown(shown + PAGE)}>{ts('more')}</Button> : null}
    </div>
  );
}

/** What Meta calls a way to pay, or a person typed. */
export function method(t: ReturnType<typeof useTranslations<'Store'>>, name: string): string {
  const key = name.toLowerCase();
  return t.has(`methods.${key as 'upi'}`) ? t(`methods.${key as 'upi'}`) : name;
}
