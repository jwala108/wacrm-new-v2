'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { rupees } from '@/lib/store/money';
import { createClient } from '@/lib/supabase/client';
import { useStoreOn } from './parts';

interface Counts { open: number; look: number; received: number; due: number }
const ROW = 'flex min-h-12 w-full items-center gap-2.5 border-b border-border text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** Store on the dashboard. Nothing until it is started. */
export function StoreList() {
  const t = useTranslations('Store.dash');
  const { accountId } = useAuth();
  const on = useStoreOn(accountId, true);
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (!on || !accountId) return;
    const db = createClient();
    let here = true;
    void Promise.all([
      db.from('store_orders').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open'),
      db.from('store_orders').select('id, documents:store_documents!inner(id)', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open').eq('documents.status', 'received'),
      db.rpc('store_money', { p_account: accountId }),
    ]).then(([open, look, money]) => here && !money.error && setCounts({ open: open.count ?? 0, look: look.count ?? 0, received: money.data.received, due: money.data.due }));
    return () => {
      here = false;
    };
  }, [on, accountId]);
  if (!on || !counts) return null;
  const rows = [
    ['open', '/store', String(counts.open)],
    ...(counts.look ? [['look', '/store?tab=documents', String(counts.look)]] : []),
    ['due', '/store?tab=payments', rupees(counts.due)],
    ['received', '/store?tab=payments', rupees(counts.received)],
  ] as ['open' | 'look' | 'due' | 'received', string, string][];
  return (
    <section aria-label={t('title')}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2.5">
        <h2 className="text-[15px] font-semibold">{t('title')}</h2>
        <Link href="/store" className="text-sm font-medium text-primary hover:underline">{t('openStore')}</Link>
      </div>
      {rows.map(([key, href, value]) => (
        <Link key={key} href={href} className={ROW}>
          <span className="flex-1">{t(key)}</span>
          <strong className="text-base font-semibold tabular-nums">{value}</strong>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </Link>
      ))}
    </section>
  );
}
