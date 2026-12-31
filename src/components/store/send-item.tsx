'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { rupees } from '@/lib/store/money';
import { useItems } from './lines';
import { STORE } from './parts';
import { Photo } from './price-list';

const MOST = 5;
const SHOWN = 50;

/** Pick from the price list and send it into the open chat. */
export function SendItem({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const t = useTranslations('Store.send');
  const { accountId } = useAuth();
  const items = useItems(accountId);
  const { busy, call } = useCall();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const words = search.trim().toLowerCase();
  const found = (items ?? []).filter((i) => i.in_stock && (!words || `${i.name} ${i.sku ?? ''}`.toLowerCase().includes(words)));
  const send = async () => {
    if (!(await call(`${STORE}/send`, 'POST', { contact_id: contactId, item_ids: picked }))) return;
    toast.success(t('sent', { count: picked.length }));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('title')}</DialogTitle><DialogDescription>{t('text', { max: MOST })}</DialogDescription></DialogHeader>
        {!items ? <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /> : (
          <>
            <Input type="search" aria-label={t('search')} placeholder={t('search')} className="h-10" value={search} onChange={(e) => setSearch(e.target.value)} />
            {found.length === 0 ? <p className="text-sm text-muted-foreground">{t('none')}</p> : (
              <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {found.slice(0, SHOWN).map((i) => {
                  const on = picked.includes(i.id);
                  return (
                    <li key={i.id}>
                      <label className="flex cursor-pointer items-center gap-3 p-2.5 text-sm hover:bg-muted/50">
                        <Checkbox checked={on} disabled={!on && picked.length >= MOST} onCheckedChange={(now) => setPicked(now === true ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />
                        <Photo item={i} />
                        <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
                        <span className="tabular-nums">{rupees(i.price_paise)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {found.length > SHOWN ? <p className="text-xs text-muted-foreground">{t('moreFound')}</p> : null}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button disabled={busy || picked.length === 0} onClick={() => void send()}>{busy ? <Loader2 className="animate-spin" /> : null}{t('send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
