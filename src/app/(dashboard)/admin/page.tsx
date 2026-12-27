'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { clientProblem, ClientsTable } from '@/components/agency/clients-table';
import { NewLoginDialog } from '@/components/agency/new-login-dialog';
import { useLoginCard } from '@/components/agency/use-login-card';
import { Hint } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClientRow, AgencyPlan } from '@/lib/admin/clients';
import { cn } from '@/lib/utils';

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
  const [search, setSearch] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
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

  const problems = clients.filter((c) => !c.isYou && clientProblem(c));
  const find = search.trim().toLowerCase();
  const shown = (onlyProblems ? problems : clients).filter(
    (c) => !find || `${c.name} ${c.ownerEmail}`.toLowerCase().includes(find),
  );
  const sum = (key: 'newLeads' | 'waiting') => clients.reduce((n, c) => n + c[key], 0);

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

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('tiles.clients')} value={clients.length} />
        <Tile label={t('tiles.newLeads')} value={sum('newLeads')} />
        <Tile label={t('tiles.waiting')} value={sum('waiting')} />
        <button
          type="button"
          aria-pressed={onlyProblems}
          disabled={problems.length === 0 && !onlyProblems}
          onClick={() => setOnlyProblems((v) => !v)}
          className={cn(
            'rounded-xl border bg-card p-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            onlyProblems ? 'border-primary' : 'border-border enabled:hover:border-primary/50',
          )}
        >
          <span className="block text-sm text-muted-foreground">{t('tiles.problems')}</span>
          <span className={cn('mt-1 block text-2xl font-semibold tabular-nums', problems.length > 0 && 'text-status-critical')}>
            {problems.length}
          </span>
        </button>
      </dl>

      {clients.length > 5 && (
        <div className="relative max-w-sm">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            className="h-10 pl-9"
          />
        </div>
      )}

      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t(find ? 'noneFound' : 'empty')}</p>
      ) : (
        <ClientsTable
          clients={shown}
          canManage={canManage}
          packages={more?.packages ?? []}
          packageOf={more?.packageOf ?? {}}
          onChanged={load}
          onLoginDetails={login.show}
          mayReplaceLogin={login.mayReplace}
        />
      )}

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

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
