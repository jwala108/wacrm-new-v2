'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { ClientsView } from '@/components/agency/clients-view';
import { NewLoginDialog } from '@/components/agency/new-login-dialog';
import { useLoginCard } from '@/components/agency/use-login-card';
import { Hint } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import type { AdminClientRow, AgencyPlan } from '@/lib/admin/clients';

interface ForManagers {
  plan: AgencyPlan;
  packages: { id: string; name: string }[];
  packageOf: Record<string, string>;
}

/** The agency's home: all its clients, how they are doing, and the way into each. */
export default function ClientsPage() {
  const t = useTranslations('Agency');
  const { agency } = useAgencyAccess();
  const [clients, setClients] = useState<AdminClientRow[] | null>(null);
  const [more, setMore] = useState<ForManagers | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const login = useLoginCard();
  const canManage = agency !== null && agency.role !== 'staff';

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/clients');
      const data = await res.json().catch(() => ({}));
      setLoadError(!res.ok || !Array.isArray(data?.clients));
      if (Array.isArray(data?.clients)) {
        setClients(data.clients);
        setMore(data.plan ? data : null);
      }
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (loadError && !clients) {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <p className="text-sm text-status-critical">{t('loadFailed')}</p>
        <Button type="button" variant="outline" onClick={load}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!clients) return <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">{agency?.name ?? t('title')}</h1>
        {canManage && (
          <Button
            type="button"
            className="min-h-10"
            disabled={more?.plan.mayAdd === false}
            onClick={() => {
              if (login.mayReplace()) setNewOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t('newClient')}
          </Button>
        )}
      </div>

      {more?.plan.mayAdd === false && (
        <Hint>
          {t(more.plan.overdue ? 'plan.lateText' : 'plan.fullText')}{' '}
          <Link href="/admin/plan" className="font-medium underline">{t('tabs.plan')}</Link>
        </Hint>
      )}

      {login.card}

      <ClientsView
        clients={clients}
        canManage={canManage}
        packages={more?.packages}
        packageOf={more?.packageOf}
        onChanged={load}
      />

      <NewLoginDialog
        kind="client"
        packages={more?.packages}
        copyFrom={clients}
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(details) => {
          login.show(details);
          load();
        }}
      />
    </div>
  );
}
