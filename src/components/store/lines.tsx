'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { lineOf, rupees, sumsOf, toPaise } from '@/lib/store/money';
import type { OrderLine, StoreItem, Sums } from '@/lib/store/types';
import { createClient } from '@/lib/supabase/client';
import { MoneyInput, typed } from './parts';

export interface Line {
  key: string;
  item: string;
  option: string;
  quantity: string;
  price: string;
}
const empty = (): Line => ({ key: crypto.randomUUID(), item: '', option: '', quantity: '1', price: '' });

/** Every item that can be sold now. */
export function useItems(accountId: string | null): StoreItem[] | null {
  const [items, setItems] = useState<StoreItem[] | null>(null);
  const load = useCallback(async () => {
    if (!accountId) return;
    const all: StoreItem[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await createClient().from('store_items').select('*').eq('account_id', accountId).eq('is_on', true).order('name').order('id').range(from, from + 999);
      all.push(...((data ?? []) as StoreItem[]));
      if ((data?.length ?? 0) < 1000) break;
    }
    setItems(all);
  }, [accountId]);
  useEffect(() => {
     
    void load();
  }, [load]);
  return items;
}

/** What the lines come to; null while one of them is not filled in right. */
export function readLines(lines: Line[], items: StoreItem[], delivery: number | null, discount: number | null): { wanted: object[]; sums: Sums; kind: StoreItem['kind'] } | null {
  if (delivery === null || discount === null) return null;
  const read = lines.map((l) => {
    const item = items.find((i) => i.id === l.item);
    const price = toPaise(l.price);
    const quantity = /^\d{1,4}$/.test(l.quantity) ? Number(l.quantity) : 0;
    if (!item || price === null || quantity < 1 || (item.options.length > 0 && !item.options.some((o) => o.id === l.option))) return null;
    return { item, quantity, wanted: { item_id: item.id, option_id: l.option || null, quantity, price_paise: price }, ...lineOf(item, price, quantity) };
  });
  if (read.some((r) => !r)) return null;
  const good = read as NonNullable<(typeof read)[number]>[];
  return { wanted: good.map((r) => r.wanted), sums: sumsOf(good, delivery, discount), kind: good.some((r) => r.item.kind === 'product') ? 'product' : 'service' };
}

export const newLines = () => [empty()];
/** The lines of an order that is there, as they are typed. */
export const linesOf = (lines: OrderLine[], items: StoreItem[]): Line[] => lines.map((l) => {
  const item = items.find((i) => i.id === l.item_id);
  return { key: crypto.randomUUID(), item: item?.id ?? '', option: l.option_id ?? '', quantity: String(l.quantity), price: typed(item && !item.gst_included ? l.net_paise : Math.round(l.total_paise / l.quantity)) };
});

export function LinesEditor({ lines, items, onChange, plain }: { lines: Line[]; items: StoreItem[]; onChange: (lines: Line[]) => void; plain?: boolean }) {
  const t = useTranslations('Store.form');
  const set = (key: string, change: Partial<Line>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...change } : l)));
  return (
    <fieldset className="space-y-3">
      <legend className={plain ? 'sr-only' : 'mb-2 text-sm font-medium'}>{t('items')}</legend>
      {lines.map((l) => {
        const item = items.find((i) => i.id === l.item);
        return (
          <div key={l.key} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex gap-2">
              <Pick aria-label={t('item')} required className="h-10 flex-1" value={l.item} onChange={(e) => {
                const next = items.find((i) => i.id === e.target.value);
                set(l.key, { item: next?.id ?? '', option: '', price: typed(next?.price_paise) });
              }}>
                <option value="" disabled>{t('pickItem')}</option>
                {items.map((i) => <option key={i.id} value={i.id} disabled={!i.in_stock}>{i.name}{i.in_stock ? '' : ` (${t('out')})`}</option>)}
              </Pick>
              {lines.length > 1 ? <Button type="button" variant="ghost" size="icon" className="size-10" aria-label={t('removeItem')} onClick={() => onChange(lines.filter((x) => x.key !== l.key))}><X /></Button> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {item && item.options.length > 0 ? (
                <Pick aria-label={t('option')} required className="h-10 flex-[1_1_9rem]" value={l.option} onChange={(e) => set(l.key, { option: e.target.value, price: typed(item.options.find((o) => o.id === e.target.value)?.price_paise ?? item.price_paise) })}>
                  <option value="" disabled>{t('pickOption')}</option>
                  {item.options.map((o) => <option key={o.id} value={o.id} disabled={!o.in_stock}>{o.name}{o.in_stock ? '' : ` (${t('out')})`}</option>)}
                </Pick>
              ) : null}
              <label className="flex items-center gap-2 text-sm text-muted-foreground">{t('quantity')}<Input required inputMode="numeric" pattern="[1-9][0-9]{0,3}" className="h-10 w-16 text-foreground" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value.trim() })} /></label>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">{t('price')}<MoneyInput required className="w-32 text-foreground" value={l.price} onChange={(e) => set(l.key, { price: e.target.value })} /></label>
            </div>
            {item && Number(item.gst_percent) > 0 ? <p className="text-xs text-muted-foreground">{t(item.gst_included ? 'gstIn' : 'gstOnTop', { rate: Number(item.gst_percent) })}</p> : null}
          </div>
        );
      })}
      {lines.length < 50 ? <Button type="button" variant="outline" onClick={() => onChange([...lines, empty()])}><Plus />{t('addItem')}</Button> : null}
    </fieldset>
  );
}

export function SumsList({ sums }: { sums: Sums }) {
  const t = useTranslations('Store.sums');
  const rows = ([['subtotal', sums.subtotal_paise], ['tax', sums.tax_paise], ['delivery', sums.delivery_paise], ['discount', -sums.discount_paise]] as const).filter(([, v]) => v !== 0);
  return (
    <dl className="space-y-1 text-sm">
      {rows.length > 1 ? rows.map(([key, value]) => (
        <div key={key} className="flex justify-between gap-4 text-muted-foreground"><dt>{t(key)}</dt><dd className="tabular-nums">{rupees(value)}</dd></div>
      )) : null}
      <div className="flex justify-between gap-4 font-semibold"><dt>{t('total')}</dt><dd className="tabular-nums">{rupees(sums.total_paise)}</dd></div>
    </dl>
  );
}
