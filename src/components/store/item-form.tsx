'use client';

import { useRef, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { SwitchRow, useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { Textarea } from '@/components/ui/textarea';
import { MEDIA_MAX_BYTES_BY_KIND, uploadAccountMedia } from '@/lib/storage/upload-media';
import { toPaise } from '@/lib/store/money';
import type { ItemKind, StoreItem } from '@/lib/store/types';
import { MoneyInput, STORE, typed, type Shop } from './parts';
import { Photo } from './price-list';

interface TypedOption { key: string; id?: string; name: string; price: string; in_stock: boolean }

export function ItemForm({ item, shop, onClose, onSaved }: { item: StoreItem | null; shop: Shop; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Store.item');
  const { busy, call } = useCall();
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? (shop.settings.kind === 'products' ? 'product' : 'service'));
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState(typed(item?.price_paise));
  const [gst, setGst] = useState(String(Number(item?.gst_percent ?? 0)));
  const [included, setIncluded] = useState(item?.gst_included ?? true);
  const [description, setDescription] = useState(item?.description ?? '');
  const [photo, setPhoto] = useState(item?.photo_url ?? null);
  const [sku, setSku] = useState(item?.sku ?? '');
  const [on, setOn] = useState(item?.is_on ?? true);
  const [options, setOptions] = useState<TypedOption[]>((item?.options ?? []).map((o) => ({ key: o.id, id: o.id, name: o.name, price: typed(o.price_paise), in_stock: o.in_stock })));
  const [documents, setDocuments] = useState((item?.documents ?? []).join('\n'));
  const [loading, setLoading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const wait = busy || loading;

  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (!['image/jpeg', 'image/png'].includes(chosen.type) || chosen.size > MEDIA_MAX_BYTES_BY_KIND.image) return void toast.error(t('photoWrong'));
    setLoading(true);
    try {
      setPhoto((await uploadAccountMedia('chat-media', chosen)).mediaUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('photoWrong'));
    } finally {
      setLoading(false);
    }
  };
  const save = async () => {
    const paise = toPaise(price);
    const optionPrices = options.map((o) => (o.price.trim() ? toPaise(o.price) : null));
    const rate = Number(gst || 0);
    if (paise === null || paise < 100 || options.some((o, i) => o.price.trim() && (optionPrices[i] ?? 0) < 100)) return void toast.error(t('priceWrong'));
    if (!(rate >= 0 && rate <= 40)) return void toast.error(t('gstWrong'));
    if (new Set(options.map((o) => o.name.trim().toLowerCase())).size < options.length) return void toast.error(t('optionTwice'));
    const saved = await call(`${STORE}/items`, 'POST', {
      ...(item && { id: item.id }), kind, name, price_paise: paise, gst_percent: rate, gst_included: included, description, photo_url: photo, sku, in_stock: item?.in_stock ?? true, is_on: on,
      options: options.map((o, i) => ({ id: o.id, name: o.name, price_paise: optionPrices[i], in_stock: o.in_stock })),
      documents: documents.split('\n').map((d) => d.trim()).filter(Boolean),
    });
    if (!saved) return;
    toast.success(t('saved'));
    onClose();
    await onSaved();
  };
  const remove = async () => {
    if (!item || !window.confirm(t('removeConfirm', { name: item.name }))) return;
    if (!(await call(`${STORE}/items`, 'DELETE', { id: item.id }))) return;
    onClose();
    await onSaved();
  };
  const setOption = (key: string, change: Partial<TypedOption>) => setOptions(options.map((o) => (o.key === key ? { ...o, ...change } : o)));

  return (
    <Dialog open onOpenChange={(open) => !open && !wait && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader><DialogTitle>{t(item ? 'edit' : 'add')}</DialogTitle></DialogHeader>
          {shop.settings.kind === 'both' || (item && (item.kind === 'product') !== (shop.settings.kind === 'products'))
            ? <Segments label={t('kind')} value={kind} options={(['service', 'product'] as const).map((value) => ({ value, label: t(value) }))} onPick={setKind} /> : null}
          <Field id="item-name" label={t('name')}><Input id="item-name" required className="h-10" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="item-price" label={t('price')}><MoneyInput id="item-price" required value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
            <Field id="item-gst" label={t('gst')}><Input id="item-gst" inputMode="decimal" className="h-10" maxLength={5} value={gst} onChange={(e) => setGst(e.target.value)} /></Field>
          </div>
          {Number(gst) > 0 ? <Segments label={t('gstHow')} value={included ? 'in' : 'top'} options={[{ value: 'in', label: t('gstIn') }, { value: 'top', label: t('gstTop') }]} onPick={(v) => setIncluded(v === 'in')} /> : null}
          <Field id="item-text" label={t('description')} hint={t('descriptionHint')}><Textarea id="item-text" rows={3} maxLength={600} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <div className="flex flex-wrap items-center gap-3">
            <Photo item={{ photo_url: photo }} />
            <input ref={file} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
            <Button type="button" variant="outline" disabled={wait} onClick={() => file.current?.click()}>{loading ? <Loader2 className="animate-spin" /> : null}{t(photo ? 'photoChange' : 'photoAdd')}</Button>
            {photo ? <Button type="button" variant="ghost" onClick={() => setPhoto(null)}>{t('photoRemove')}</Button> : null}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('options')}</legend>
            <p className="text-xs text-muted-foreground">{t('optionsHint')}</p>
            {options.map((o) => (
              <div key={o.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input required aria-label={t('optionName')} placeholder={t('optionName')} className="h-10 flex-[1_1_9rem]" maxLength={24} value={o.name} onChange={(e) => setOption(o.key, { name: e.target.value })} />
                <MoneyInput aria-label={t('optionPrice')} placeholder={t('samePrice')} className="w-36" value={o.price} onChange={(e) => setOption(o.key, { price: e.target.value })} />
                <Button type="button" variant="outline" className="h-10" aria-pressed={o.in_stock} onClick={() => setOption(o.key, { in_stock: !o.in_stock })}>{t(o.in_stock ? 'inStock' : 'outOfStock')}</Button>
                <Button type="button" variant="ghost" size="icon" aria-label={t('optionRemove')} onClick={() => setOptions(options.filter((x) => x.key !== o.key))}><X /></Button>
              </div>
            ))}
            {options.length < 10 ? <Button type="button" variant="outline" onClick={() => setOptions([...options, { key: crypto.randomUUID(), name: '', price: '', in_stock: true }])}><Plus />{t('optionAdd')}</Button> : null}
          </fieldset>
          <Field id="item-documents" label={t('documents')} hint={t('documentsHint')}><Textarea id="item-documents" rows={3} value={documents} placeholder={t('documentsExample')} onChange={(e) => setDocuments(e.target.value)} /></Field>
          <Field id="item-sku" label={t('sku')} hint={t('skuHint')}><Input id="item-sku" className="h-10" maxLength={60} pattern="[^\s]*" value={sku} onChange={(e) => setSku(e.target.value)} /></Field>
          <ul className="rounded-xl border border-border text-sm"><SwitchRow id="item-on" label={t('on')} hint={t('onHint')} checked={on} onChange={setOn} /></ul>
          <DialogFooter>
            {item ? <Button type="button" variant="destructive" className="sm:mr-auto" disabled={wait} onClick={() => void remove()}>{t('remove')}</Button> : null}
            <Button type="button" variant="outline" disabled={wait} onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={wait}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
