'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { postJson } from '@/components/agency/clients-table';
import { NewLoginDialog } from '@/components/agency/new-login-dialog';
import { useLoginCard } from '@/components/agency/use-login-card';
import { Button } from '@/components/ui/button';

interface AgencyRow {
  id: string;
  name: string;
  disabledAt: string | null;
  owner: string | null;
  clients: number;
}

/** For the platform's owner: the agencies that use this CRM. Their clients stay theirs. */
export default function AgenciesPage() {
  const t = useTranslations('Agency');
  const { agency: mine } = useAgencyAccess();
  const [agencies, setAgencies] = useState<AgencyRow[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const login = useLoginCard();

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/agencies').catch(() => null);
    const data = await res?.json().catch(() => null);
    if (Array.isArray(data?.agencies)) setAgencies(data.agencies);
    else toast.error(t('actionFailed'));
  }, [t]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const block = async (row: AgencyRow) => {
    const blocked = !row.disabledAt;
    if (blocked && !window.confirm(t('blockAgencyConfirm', { name: row.name }))) return;
    setBusy(row.id);
    const { ok } = await postJson(`/api/admin/agencies/${row.id}`, { blocked }, 'PATCH');
    if (!ok) toast.error(t('actionFailed'));
    await load();
    setBusy(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">{t('tabs.agencies')}</h1>
        <Button
          type="button"
          className="min-h-10"
          onClick={() => {
            if (login.mayReplace()) setNewOpen(true);
          }}
        >
          <Plus className="size-4" />
          {t('newAgency')}
        </Button>
      </div>
      {login.card}
      {!agencies ? (
        <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {agencies.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-foreground">{row.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {row.disabledAt ? t('problem.blocked') : row.owner}
                </p>
              </div>
              <span className="text-sm text-muted-foreground">{t('clientCount', { count: row.clients })}</span>
              {row.id !== mine?.id && (
                <Button type="button" variant="outline" disabled={busy === row.id} onClick={() => block(row)}>
                  {t(row.disabledAt ? 'unblock' : 'block')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <NewLoginDialog
        kind="agency"
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(details) => {
          login.show(details);
          void load();
        }}
      />
    </div>
  );
}
