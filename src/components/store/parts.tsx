'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslations } from 'next-intl';

import { Pill } from '@/components/drip/parts';
import { Input } from '@/components/ui/input';
import { payState } from '@/lib/store/money';
import type { StoreOrder, StoreSettings, StoreStep } from '@/lib/store/types';
import { createClient } from '@/lib/supabase/client';

export const STORE = '/api/store';

const TONE = {
  due: 'todo', part: 'todo', checking: 'todo', extra: 'todo', refund_due: 'todo', refunding: 'todo', paid: 'good', refunded: 'plain', part_refunded: 'plain', none: 'plain',
} as const;

export function PayPill({ order }: { order: StoreOrder }) {
  const t = useTranslations('Store.pay');
  if (order.total_paise === 0) return null;
  const state = payState(order);
  return <Pill tone={TONE[state]}>{t(state)}</Pill>;
}

export function StepPill({ order, step }: { order: Pick<StoreOrder, 'status'>; step: string | null | undefined }) {
  const t = useTranslations('Store');
  if (order.status === 'cancelled') return <Pill>{t('cancelled')}</Pill>;
  return <Pill tone={order.status === 'done' ? 'good' : 'plain'}>{step ?? t('noStep')}</Pill>;
}

export function MoneyInput(props: ComponentProps<typeof Input>) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">₹</span>
      <Input inputMode="decimal" autoComplete="off" maxLength={14} {...props} className={`h-10 pl-7 ${props.className ?? ''}`} />
    </div>
  );
}

/** For an input: 149950 to "1499.5". */
export const typed = (paise: number | null | undefined) => (paise == null ? '' : String(paise / 100));

export interface OrderRow extends StoreOrder {
  step: { name: string } | null;
  lines: { name: string; quantity: number }[];
  documents: { id: string; status: string }[];
}
export const ORDER_ROW = '*, step:store_steps(name), lines:store_order_items(name, quantity), documents:store_documents(id, status)';

/** The steps are there once Store was started, and any member may read them. Asked once a minute at most. */
let asked: { account: string; at: number; answer: Promise<boolean> } | null = null;
export function useStoreOn(accountId: string | null, wanted: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!accountId || !wanted) return;
    if (!asked || asked.account !== accountId || Date.now() - asked.at > 60_000) {
      const answer = Promise.resolve(createClient().from('store_steps').select('id').eq('account_id', accountId).limit(1)).then(({ data }) => Boolean(data?.length));
      asked = { account: accountId, at: Date.now(), answer };
    }
    let here = true;
    void asked.answer.then((x) => here && setOn(x));
    return () => {
      here = false;
    };
  }, [accountId, wanted]);
  return on && wanted;
}

export interface Shop {
  settings: Omit<StoreSettings, 'feed_token'>;
  steps: StoreStep[];
}
