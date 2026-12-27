'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { AgencyPlanDialog } from '@/components/agency/agency-plan-dialog';
import { NewLoginDialog } from '@/components/agency/new-login-dialog';
import { PlansBox, type PlanRow } from '@/components/agency/plans-box';
import { postJson } from '@/components/agency/post-json';
import { useLoginCard } from '@/components/agency/use-login-card';
import { Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import type { AgencyPlan } from '@/lib/admin/clients';

interface AgencyRow extends AgencyPlan {
  id: string;
  name: string;
  disabledAt: string | null;
  owner: string | null;
  ownLimit: number | null;
}

/** For the platform's owner: the agencies that use this CRM. Their clients stay theirs. */
export default function AgenciesPage() {
  const t = useTranslations('Agency');
  const { agency: mine } = useAgencyAccess();
  const [agencies, setAgencies] = useState<AgencyRow[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [planOf, setPlanOf] = useState<AgencyRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const login = useLoginCard();

  const load = useCallback(async () => {
    const [data, list] = await Promise.all(['/api/admin/agencies', '/api/admin/plans'].map((url) => fetch(url).then((res) => res.json()).catch(() => null)));
    if (Array.isArray(list?.plans)) setPlans(list.plans);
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
              <span className="text-sm text-muted-foreground">
                {row.limit === null ? t('clientCount', { count: row.clients }) : t('plan.of', { count: row.clients, limit: row.limit })}
              </span>
              {row.overdue && <Pill tone="todo">{t('plan.late')}</Pill>}
              <Button type="button" variant="outline" onClick={() => setPlanOf(row)}>{row.plan ?? t('tabs.plan')}</Button>
              {row.id !== mine?.id && (
                <Button type="button" variant="outline" disabled={busy === row.id} onClick={() => block(row)}>
                  {t(row.disabledAt ? 'unblock' : 'block')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <PlansBox plans={plans} onSaved={load} />
      {planOf && <AgencyPlanDialog row={planOf} plans={plans} onClose={() => setPlanOf(null)} onSaved={load} />}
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
