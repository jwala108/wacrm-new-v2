'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageIcon, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { Pill } from '@/components/drip/parts';
import { LIST, useCall } from '@/components/exam/parts';
import { saveFile } from '@/components/exam/questions';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { itemsToCsv } from '@/lib/store/list';
import { rupees } from '@/lib/store/money';
import type { StoreItem } from '@/lib/store/types';
import { createClient } from '@/lib/supabase/client';
import { ItemForm } from './item-form';
import { STORE, type Shop } from './parts';

const PAGE = 100;

export function PriceList({ shop, manages, canEdit }: { shop: Shop; manages: boolean; canEdit: boolean }) {
  const t = useTranslations('Store.list');
  const { accountId } = useAuth();
  const { busy, call } = useCall();
  const [items, setItems] = useState<StoreItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<StoreItem | 'new' | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const all: StoreItem[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await createClient().from('store_items').select('*').eq('account_id', accountId).order('name').order('id').range(from, from + 999);
      setFailed(Boolean(error));
      if (error) return;
      all.push(...(data as StoreItem[]));
      if (data.length < 1000) break;
    }
    setItems(all);
  }, [accountId]);
  useEffect(() => {
     
    void load();
  }, [load]);

  const stock = async (item: StoreItem, in_stock: boolean) => {
    if (await call(`${STORE}/items`, 'PATCH', { id: item.id, in_stock })) setItems((now) => now?.map((i) => (i.id === item.id ? { ...i, in_stock } : i)) ?? null);
  };
  const bring = async (chosen: File | undefined) => {
    if (!chosen) return;
    const text = await chosen.text();
    if (file.current) file.current.value = '';
    const done = await call<{ added: number; changed: number; wrong: number[] }>(`${STORE}/items/file`, 'POST', { text });
    if (!done) return;
    if (done.wrong.length) toast.warning(t('fileWrong', { added: done.added, changed: done.changed, lines: done.wrong.slice(0, 20).join(', ') }), { duration: 15_000 });
    else toast.success(t('fileDone', { added: done.added, changed: done.changed }));
    await load();
  };
  const example = () => saveFile('price-list-example.csv', 'text/csv', itemsToCsv([
    { kind: 'service', name: t('example.service'), price_paise: 1_499_00, gst_percent: 18, gst_included: false, description: t('example.serviceText'), photo_url: null, options: [], in_stock: true, is_on: true, documents: ['PAN card', 'Address proof'], sku: null },
    { kind: 'product', name: t('example.product'), price_paise: 599_00, gst_percent: 5, gst_included: true, description: t('example.productText'), photo_url: null, options: [{ id: 'a', name: 'M', price_paise: null, in_stock: true }, { id: 'b', name: 'XL', price_paise: 649_00, in_stock: true }], in_stock: true, is_on: true, documents: [], sku: 'TS-1' },
  ]));

  if (!items) return <Waiting failed={failed} onRetry={() => void load()} />;
  const words = search.trim().toLowerCase();
  const found = words ? items.filter((i) => `${i.name} ${i.sku ?? ''}`.toLowerCase().includes(words)) : items;
  const add = manages ? <Button onClick={() => setEditing('new')}><Plus />{t('add')}</Button> : null;
  return (
    <div className="space-y-4">
      <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void bring(e.target.files?.[0])} />
      <div className="flex flex-wrap items-center gap-3">
        {items.length > 0 ? <Input type="search" aria-label={t('search')} placeholder={t('search')} className="h-10 w-full sm:w-64" value={search} onChange={(e) => setSearch(e.target.value)} /> : null}
        {manages ? (
          <div className="flex gap-2 sm:ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" disabled={busy}>{t('file')}</Button>} />
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onClick={() => file.current?.click()}>{t('fileIn')}</DropdownMenuItem>
                {items.length > 0 ? <DropdownMenuItem render={<a href={`${STORE}/items/file`} download />}>{t('fileOut')}</DropdownMenuItem> : null}
                <DropdownMenuItem onClick={example}>{t('fileExample')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {add}
          </div>
        ) : null}
      </div>
      {items.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-border bg-card p-6">
          <p className="font-semibold">{t('empty')}</p>
          <p className="max-w-[65ch] text-sm text-muted-foreground">{t(manages ? 'emptyText' : 'emptyAsk')}</p>
        </div>
      ) : found.length === 0 ? <p className="text-sm text-muted-foreground">{t('notFound')}</p> : (
        <ul className={LIST}>
          {found.slice(0, shown).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
              <Photo item={i} />
              <span className="min-w-0 flex-[1_1_12rem]">
                {manages ? <button type="button" className="block max-w-full truncate text-left font-medium hover:text-primary hover:underline" onClick={() => setEditing(i)}>{i.name}</button> : <span className="block truncate font-medium">{i.name}</span>}
                <span className="block truncate text-[13px] text-muted-foreground">{[
                  shop.settings.kind === 'both' ? t(i.kind) : null,
                  i.options.length ? i.options.map((o) => o.name).join(', ') : null,
                  i.documents.length ? t('documents', { count: i.documents.length }) : null,
                  i.sku,
                ].filter(Boolean).join(' · ') || i.description}</span>
              </span>
              {i.is_on ? null : <Pill>{t('hidden')}</Pill>}
              <span className="text-right tabular-nums"><span className="font-medium">{rupees(i.price_paise)}</span>{Number(i.gst_percent) > 0 && !i.gst_included ? <span className="block text-xs text-muted-foreground">{t('plusGst', { rate: Number(i.gst_percent) })}</span> : null}</span>
              <label className="flex w-28 items-center justify-end gap-2 text-[13px] text-muted-foreground">
                {t(i.in_stock ? (i.kind === 'product' ? 'inStock' : 'available') : i.kind === 'product' ? 'outOfStock' : 'notAvailable')}
                <Switch aria-label={t('stockOf', { name: i.name })} checked={i.in_stock} disabled={!canEdit || busy} onCheckedChange={(on) => void stock(i, on)} />
              </label>
            </li>
          ))}
        </ul>
      )}
      {found.length > shown ? <Button variant="outline" onClick={() => setShown(shown + PAGE)}>{t('more')}</Button> : null}
      {editing ? <ItemForm item={editing === 'new' ? null : editing} shop={shop} onClose={() => setEditing(null)} onSaved={load} /> : null}
    </div>
  );
}

export function Photo({ item }: { item: Pick<StoreItem, 'photo_url'> }) {
  return item.photo_url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={item.photo_url} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg border border-border object-cover" />
    : <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><ImageIcon className="size-4" /></span>;
}
