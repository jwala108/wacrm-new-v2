'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import { useLoad } from '@/components/agency/use-load';
import { Act, PanelLine, PanelNote, PanelRow } from '@/components/leads/panel-parts';
import { useAuth } from '@/hooks/use-auth';
import { dueOf, rupees } from '@/lib/store/money';
import type { StoreState } from '@/lib/store/state';
import { itemsText } from '@/lib/store/text';
import { createClient } from '@/lib/supabase/client';
import { OrderDialog } from './order-dialog';
import { OrderForm } from './order-form';
import { ORDER_ROW, PayPill, STORE, StepPill, useStoreOn, type OrderRow } from './parts';

const TOP = 3;

/** A lead's orders in the lead panel. Nothing until Store is started. */
export function LeadOrders({ contactId, name, canEdit, version }: { contactId: string; name: string; canEdit: boolean; version: number }) {
  const { accountId } = useAuth();
  return useStoreOn(accountId, true) ? <Orders contactId={contactId} name={name} canEdit={canEdit} version={version} /> : null;
}

function Orders({ contactId, name, canEdit, version }: { contactId: string; name: string; canEdit: boolean; version: number }) {
  const t = useTranslations('Store.lead');
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  // Only asked for when something is opened.
  const { data } = useLoad<StoreState>(open ? STORE : null);
  const load = useCallback(async () => {
    const { data: rows } = await createClient().from('store_orders').select(ORDER_ROW).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(50);
    if (rows) setOrders(rows as unknown as OrderRow[]);
  }, [contactId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  const live = orders.filter((o) => o.status !== 'cancelled');
  const due = live.reduce((sum, o) => sum + dueOf(o), 0);
  const missing = live.filter((o) => o.status === 'open').flatMap((o) => o.documents).filter((d) => d.status === 'missing' || d.status === 'again').length;
  const shop = data?.settings ? { settings: data.settings, steps: data.steps } : null;
  return (
    <PanelRow label={t('label')} data-testid="lead-orders">
      {orders.length === 0 ? <PanelLine className="text-muted-foreground">{t('none')}</PanelLine> : (all ? orders : orders.slice(0, TOP)).map((o) => (
        <PanelLine key={o.id} className="flex-wrap">
          <button type="button" className="min-w-0 flex-1 basis-24 truncate text-left hover:text-primary" onClick={() => setOpen(o.id)}>#{o.number} <span className="text-muted-foreground">{itemsText(o.lines)}</span></button>
          <StepPill order={o} step={o.step?.name} /><PayPill order={o} />
        </PanelLine>
      ))}
      {due > 0 || missing > 0 ? <PanelNote>{[due > 0 ? t('due', { amount: rupees(due) }) : null, missing > 0 ? t('documents', { count: missing }) : null].filter(Boolean).join(', ')}</PanelNote> : null}
      <div className="-mt-1 flex gap-4">
        {canEdit ? <Act onClick={() => setOpen('new')}>{t('new')}</Act> : null}
        {orders.length > TOP ? <Act aria-expanded={all} onClick={() => setAll(!all)}>{t(all ? 'less' : 'all', { count: orders.length })}</Act> : null}
      </div>
      {open === 'new' && shop ? <OrderForm shop={shop} contactId={contactId} name={name} onClose={() => setOpen(null)} onSaved={(id) => { void load(); setOpen(id); }} />
        : open && shop ? <OrderDialog key={open} id={open} shop={shop} onClose={() => setOpen(null)} onChanged={() => void load()} /> : null}
    </PanelRow>
  );
}
