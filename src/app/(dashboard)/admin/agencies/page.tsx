'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Ban, CreditCard, Ellipsis, KeyRound, Loader2, Phone, Plus, SlidersHorizontal, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { AccountList, AccountRow, RANK } from '@/components/agency/account-row';
import { AgencyLimits } from '@/components/agency/agency-limits';
import { AgencyPlanDialog } from '@/components/agency/agency-plan-dialog';
import { matchesSearch, SearchBox } from '@/components/agency/clients-view';
import { LoginDialog } from '@/components/agency/login-dialog';
import { NewLoginDialog } from '@/components/agency/new-login-dialog';
import { PhoneDialog } from '@/components/agency/phone-dialog';
import { PlansBox, type PlanRow } from '@/components/agency/plans-box';
import { postJson } from '@/components/agency/post-json';
import { useLoginCard } from '@/components/agency/use-login-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { stateOf, type Problem } from '@/lib/admin/client-health';
import type { AdminClientRow, AgencyPlan } from '@/lib/admin/clients';

interface AgencyRow extends AgencyPlan {
  /** Of the agency. */
  id: string;
  name: string;
  disabledAt: string | null;
  ownLimit: number | null;
  domain: string | null;
  limits: object;
  panel: object;
  /** The agency's own CRM account: its owner's login, mobile and health. */
  home: AdminClientRow | null;
}
type Act = { kind: 'login' | 'limits' | 'phone' | 'plan'; row: AgencyRow };

const problemsOf = (row: AgencyRow, home: AdminClientRow): Problem[] =>
  row.overdue && !home.blocked ? [{ key: 'planLate', level: 'stopped', since: row.paidUntil }, ...home.problems] : home.problems;

/** For the platform's owner: the agencies that use this CRM. Each looks after its own clients. */
export default function AgenciesPage() {
  const t = useTranslations('Agency');
  const router = useRouter();
  const { agency: mine } = useAgencyAccess();
  const [agencies, setAgencies] = useState<AgencyRow[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [act, setAct] = useState<Act | null>(null);
  const [search, setSearch] = useState('');
  const close = () => setAct(null);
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
        <>
          <SearchBox value={search} onChange={setSearch} />
          <AccountList>
            {agencies
              .filter((g) => matchesSearch(search, g.name, g.home?.ownerEmail ?? '', g.home?.phone ?? null))
              .map((row) => ({ row, home: row.home && { ...row.home, problems: problemsOf(row, row.home) } }))
              .sort((a, b) => RANK[stateOf(a.home?.problems ?? [])] - RANK[stateOf(b.home?.problems ?? [])])
              .map(({ row, home }) => {
                const mineToo = row.id === mine?.id;
                const count = row.limit === null ? t('clientCount', { count: row.clients }) : t('plan.of', { count: row.clients, limit: row.limit });
                // Its owner has gone to another team: nothing to sign in to.
                if (!home) return <li key={row.id} className="px-4 py-3.5 text-sm lg:col-span-full">{row.name}</li>;
                return (
                  <AccountRow
                    key={row.id}
                    row={home}
                    name={row.name}
                    canOpen={false}
                    tags={mineToo ? <span className="shrink-0 text-xs text-muted-foreground">{t('you')}</span> : null}
                    figures={count}
                    facts={[
                      [t('tabs.clients'), count],
                      [t('tabs.plan'), row.plan ?? t('plan.none')],
                      [t('limits.domain'), row.domain ?? t('health.notConnected')],
                      [t('limits.taken'), String(Object.keys(row.limits).length + Object.keys(row.panel).length)],
                    ]}
                    actions={!mineToo && (
                      <>
                        <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" onClick={() => setAct({ kind: 'login', row })}>
                          <KeyRound /> {t('login')}
                        </Button>
                        <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" aria-label={t('limits.menu')} title={t('limits.menu')} onClick={() => setAct({ kind: 'limits', row })}>
                          <SlidersHorizontal />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button type="button" variant="ghost" className="min-h-10 min-w-10 lg:min-h-8 lg:min-w-8" aria-label={t('moreFor', { name: row.name })} />}>
                            <Ellipsis />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-48">
                            <DropdownMenuItem onClick={() => router.push(`/admin/agencies/${row.id}`)}><UsersRound />{t('limits.clients')}</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setAct({ kind: 'phone', row })}><Phone />{t('phoneLabel')}</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setAct({ kind: 'plan', row })}><CreditCard />{t('tabs.plan')}</DropdownMenuItem>
                            <DropdownMenuItem disabled={busy === row.id} onClick={() => void block(row)}><Ban />{t(row.disabledAt ? 'unblock' : 'block')}</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  />
                );
              })}
          </AccountList>
        </>
      )}
      <PlansBox plans={plans} onSaved={load} />
      {act?.kind === 'plan' && <AgencyPlanDialog row={act.row} plans={plans} onClose={close} onSaved={load} />}
      {act?.kind === 'limits' && <AgencyLimits id={act.row.id} name={act.row.name} onClose={close} onSaved={() => void load()} />}
      {act?.kind === 'login' && act.row.home && <LoginDialog url={`/api/admin/clients/${act.row.home.accountId}/login`} name={act.row.name} onClose={close} onChanged={() => void load()} />}
      {act?.kind === 'phone' && act.row.home && <PhoneDialog accountId={act.row.home.accountId} name={act.row.name} phone={act.row.home.phone} onClose={close} onSaved={() => void load()} />}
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
