'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import { Waiting } from '@/components/agency/page-parts';
import { Pill } from '@/components/drip/parts';
import { LIST } from '@/components/exam/parts';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';

interface Row {
  id: string;
  number: number;
  customer: { name: string | null; phone: string | null };
  documents: { id: string; name: string; status: 'missing' | 'received' | 'ok' | 'again' }[];
}

/** Open orders whose documents are not all in and right: those to look at first. */
export function DocumentsDue({ version, onOpen }: { version: number; onOpen: (id: string) => void }) {
  const t = useTranslations('Store');
  const { accountId } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error } = await createClient().from('store_orders')
      .select('id, number, customer, documents:store_documents(id, name, status), open:store_documents!inner(id)')
      .eq('account_id', accountId).eq('status', 'open').neq('open.status', 'ok').order('created_at').order('position', { referencedTable: 'documents' }).limit(300);
    setFailed(Boolean(error));
    if (data) setRows(data as unknown as Row[]);
  }, [accountId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);
  if (!rows) return <Waiting failed={failed} onRetry={() => void load()} />;
  const has = (r: Row, status: string) => r.documents.some((d) => d.status === status);
  const groups = [
    { key: 'look', rows: rows.filter((r) => has(r, 'received')) },
    { key: 'wait', rows: rows.filter((r) => !has(r, 'received')) },
  ] as const;
  if (rows.length === 0) return <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{t('docs.none')}</p>;
  return (
    <div className="space-y-6">
      {groups.map((g) => g.rows.length ? (
        <section key={g.key} aria-label={t(`docs.${g.key}`)} className="space-y-2">
          <h2 className="text-sm font-semibold">{t(`docs.${g.key}`)} <span className="font-normal text-muted-foreground">{g.rows.length}</span></h2>
          <ul className={LIST}>
            {g.rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 p-3.5 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                  <span className="min-w-0 flex-[1_1_12rem] truncate font-medium">{r.customer.name || r.customer.phone || t('noName')}<span className="ml-2 font-normal text-muted-foreground">#{r.number}</span></span>
                  <span className="flex flex-wrap gap-1.5">
                    {r.documents.map((d) => <Pill key={d.id} tone={d.status === 'ok' ? 'good' : d.status === 'received' ? 'todo' : 'plain'}>{d.name}: {t(`docs.status.${d.status}`)}</Pill>)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null)}
    </div>
  );
}
