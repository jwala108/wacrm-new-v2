'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, TriangleAlert } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { Waiting } from '@/components/agency/page-parts';
import { LIST, useDate } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import { rupees } from '@/lib/store/money';
import { itemsText } from '@/lib/store/text';
import { createClient } from '@/lib/supabase/client';
import { ORDER_ROW, PayPill, StepPill, type OrderRow, type Shop } from './parts';

const FILTERS = ['open', 'money', 'done'] as const;
const PAGE = 50;

export function Orders({ shop, version, onOpen, onAdd, onList }: { shop: Shop; version: number; onOpen: (id: string) => void; onAdd?: () => void; onList: () => void }) {
  const t = useTranslations('Store');
  const { accountId } = useAuth();
  const params = useSearchParams();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('open');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [shown, setShown] = useState(PAGE);
  const [rows, setRows] = useState<OrderRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hasItems, setHasItems] = useState(true);
  const text = search.trim();

  const load = useCallback(async () => {
    if (!accountId) return;
    let query = createClient().from('store_orders').select(ORDER_ROW).eq('account_id', accountId);
    if (/^#?\d{1,9}$/.test(text)) query = query.eq('number', Number(text.replace('#', '')));
    else if (text) query = query.ilike('customer->>name', `%${text.replace(/[%_\\]/g, '\\$&')}%`);
    else if (filter === 'open') query = query.eq('status', 'open');
    else if (filter === 'money') query = query.or('due_paise.gt.0,owed_paise.gt.0,refund_failed.is.true');
    else query = query.neq('status', 'open');
    const { data, error } = await query.order('created_at', { ascending: false }).range(0, shown);
    setFailed(Boolean(error));
    if (error) return;
    setRows(data as unknown as OrderRow[]);
    if (!data.length) {
      const { data: item } = await createClient().from('store_items').select('id').eq('account_id', accountId).limit(1);
      setHasItems(Boolean(item?.length));
    }
  }, [accountId, text, filter, shown]);
  useEffect(() => {
    const wait = setTimeout(() => void load(), text ? 250 : 0);
    return () => clearTimeout(wait);
  }, [load, version, text]);
  // Orders and payments come in by themselves.
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && void load();
    const timer = setInterval(again, 30_000);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segments className="w-full sm:w-auto" label={t('tabs.orders')} value={filter} options={FILTERS.map((value) => ({ value, label: t(`filters.${value}`) }))} onPick={(next) => { setFilter(next); setSearch(''); setShown(PAGE); setRows(null); }} />
        <Input type="search" aria-label={t('search')} placeholder={t('search')} className="h-10 w-full sm:ml-auto sm:w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!rows ? <Waiting failed={failed} onRetry={() => void load()} /> : rows.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-6">
          <p className="font-semibold">{t(text ? 'nothingFound' : filter === 'open' ? 'noOrders' : 'noneHere')}</p>
          {!text && filter === 'open' ? (
            <>
              <p className="max-w-[65ch] text-sm text-muted-foreground">{t(hasItems ? 'noOrdersText' : 'noItemsText')}</p>
              {hasItems ? onAdd ? <Button onClick={onAdd}>{t('newOrder')}</Button> : null : <Button onClick={onList}>{t('openList')}</Button>}
            </>
          ) : null}
        </div>
      ) : (
        <>
          <ul className={LIST}>
            {rows.slice(0, shown).map((o) => <li key={o.id}><OrderLine order={o} documents={shop.settings.documents_on} onOpen={() => onOpen(o.id)} /></li>)}
          </ul>
          {rows.length > shown ? <Button variant="outline" onClick={() => setShown(shown + PAGE)}>{t('more')}</Button> : null}
        </>
      )}
    </div>
  );
}

export function OrderLine({ order: o, documents, onOpen }: { order: OrderRow; documents: boolean; onOpen: () => void }) {
  const t = useTranslations('Store');
  const date = useDate();
  const missing = o.documents.filter((d) => d.status === 'missing' || d.status === 'again').length;
  return (
    <button type="button" onClick={onOpen} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 p-3.5 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
      <span className="min-w-0 flex-[1_1_14rem]">
        <span className="block truncate font-medium">{o.customer.name || o.customer.phone || t('noName')}<span className="ml-2 font-normal text-muted-foreground">#{o.number}</span></span>
        <span className="block truncate text-[13px] text-muted-foreground">{itemsText(o.lines)}, {date(o.created_at)}</span>
      </span>
      {o.problem ? <span className="flex items-center gap-1.5 text-[13px] font-medium text-amber-700 dark:text-amber-300"><TriangleAlert aria-hidden className="size-4" />{t('toCheck')}</span> : null}
      {documents && missing > 0 && o.status === 'open' ? <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><FileText aria-hidden className="size-4" />{t('documentsMissing', { count: missing })}</span> : null}
      <StepPill order={o} step={o.step?.name} />
      <PayPill order={o} />
      <span className="ml-auto w-24 text-right font-medium tabular-nums">{rupees(o.total_paise)}</span>
    </button>
  );
}
