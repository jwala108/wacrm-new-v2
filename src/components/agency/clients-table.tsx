'use client';

import { useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Ban, Ellipsis, KeyRound, Loader2, SlidersHorizontal } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Pick, Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getDateLocale } from '@/i18n/date-locale';
import type { AdminClientRow } from '@/lib/admin/clients';
import { openClient } from '@/lib/admin/visit';
import { cn } from '@/lib/utils';

import { useApplyPackage } from './apply-package';
import { ClientFeatures } from './client-features';
import type { LoginDetails } from './login-message-card';
import { postJson } from './post-json';

type Confirm = { kind: 'reset' | 'block' | 'unblock'; row: AdminClientRow };

/** What an agency should look at first, or null when all is well. */
export function clientProblem(row: AdminClientRow): 'blocked' | 'whatsappOff' | 'whatsappAlert' | 'password' | null {
  if (row.status === 'blocked') return 'blocked';
  if (!row.whatsappConnected) return 'whatsappOff';
  if (row.whatsappAlert && row.whatsappAlert !== 'back') return 'whatsappAlert';
  if (row.status === 'password_pending') return 'password';
  return null;
}

export function ClientsTable({
  clients,
  canManage,
  packages,
  packageOf,
  onChanged,
  onLoginDetails,
  mayReplaceLogin,
}: {
  clients: AdminClientRow[];
  /** Owner and admins; staff only open clients. */
  canManage: boolean;
  packages: { id: string; name: string }[];
  /** Account to package. */
  packageOf: Record<string, string>;
  /** Reload the list after a change. */
  onChanged: () => void;
  /** A new temporary password to show once. */
  onLoginDetails: (details: LoginDetails) => void;
  /** False when the person chose to keep the login message already on screen. */
  mayReplaceLogin: () => boolean;
}) {
  const t = useTranslations('Agency');
  const dateLocale = getDateLocale(useLocale());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [setup, setSetup] = useState<AdminClientRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const give = useApplyPackage(() => {
    setPicked([]);
    onChanged();
  });
  // A search may hide some that are ticked; only what is on screen counts.
  const chosen = clients.filter((c) => picked.includes(c.accountId)).map((c) => c.accountId);
  const canPick = canManage && packages.length > 0;

  const ago = (iso: string | null) =>
    iso ? formatDistanceToNow(new Date(iso), { locale: dateLocale, addSuffix: true }) : t('never');

  const runConfirm = async () => {
    if (!confirm) return;
    const { kind, row } = confirm;
    const base = `/api/admin/clients/${encodeURIComponent(row.accountId)}`;
    setBusy(row.accountId);
    try {
      const { ok, data } =
        kind === 'reset'
          ? await postJson(`${base}/password`)
          : await postJson(`${base}/block`, { blocked: kind === 'block' });
      if (!ok) {
        toast.error(typeof data?.error === 'string' ? data.error : t('actionFailed'));
        return;
      }
      if (kind === 'reset') onLoginDetails({ email: data.email, password: data.password, loginUrl: data.loginUrl });
      else toast.success(t(kind === 'block' ? 'blockedToast' : 'unblockedToast', { name: row.name }));
      setConfirm(null);
    } catch {
      toast.error(t('actionFailed'));
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const open = async (row: AdminClientRow) => {
    setBusy(row.accountId);
    if (!(await openClient(row.accountId))) {
      toast.error(t('visit.failed'));
      setBusy(null);
    }
  };

  return (
    <>
      {chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-card p-3 shadow-sm">
          <span className="text-sm font-medium">{t('packages.selected', { count: chosen.length })}</span>
          <Pick
            aria-label={t('packages.give')} className="ml-auto h-10" value="" disabled={give.busy}
            onChange={(e) => void give.apply(e.target.value, chosen)}
          >
            <option value="" disabled>{t('packages.give')}</option>
            {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Pick>
          <Button type="button" variant="ghost" disabled={give.busy} onClick={() => setPicked([])}>{t('cancel')}</Button>
        </div>
      )}
      {give.dialog}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        <li aria-hidden className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_9rem_11rem] gap-4 px-4 py-2.5 text-xs text-muted-foreground lg:grid">
          <span className={cn(canPick && 'pl-7')}>{t('colClient')}</span>
          <span>{t('colNewLeads')}</span>
          <span>{t('colWaiting')}</span>
          <span>{t('colLastMessage')}</span>
        </li>
        {clients.map((row) => {
          const problem = clientProblem(row);
          const rowBusy = busy === row.accountId;
          return (
            <li
              key={row.accountId}
              className="grid grid-cols-3 items-center gap-x-4 gap-y-3 px-4 py-3.5 lg:grid-cols-[minmax(0,1fr)_7rem_6rem_9rem_11rem]"
            >
              <div className="col-span-3 flex min-w-0 items-center gap-3 lg:col-span-1">
                {canPick && (
                  <Checkbox
                    className={cn(row.isYou && 'invisible')}
                    disabled={row.isYou}
                    aria-label={t('packages.select', { name: row.name })}
                    checked={picked.includes(row.accountId)}
                    onCheckedChange={(on) => setPicked((now) => (on ? [...now, row.accountId] : now.filter((id) => id !== row.accountId)))}
                  />
                )}
                <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      !problem ? 'bg-status-good' : problem === 'password' ? 'bg-status-warning' : 'bg-status-critical',
                    )}
                  />
                  <span className="truncate font-medium text-foreground">{row.name}</span>
                  {packageOf[row.accountId] && <Pill>{packages.find((p) => p.id === packageOf[row.accountId])?.name}</Pill>}
                  {row.isYou && <span className="shrink-0 text-xs text-muted-foreground">{t('you')}</span>}
                </div>
                <p className="truncate pl-4 text-xs text-muted-foreground">
                  {problem ? t(`problem.${problem}`) : row.ownerEmail}
                </p>
                </div>
              </div>
              <Figure label={t('colNewLeads')} value={row.newLeads} />
              <Figure label={t('colWaiting')} value={row.waiting} />
              <div className="min-w-0 text-sm text-muted-foreground">
                <span className="block text-xs lg:hidden">{t('colLastMessage')}</span>
                <span className="block truncate">{ago(row.lastInboundAt)}</span>
              </div>
              {!row.isYou && (
                <div className="col-span-3 flex justify-end gap-1.5 lg:col-span-1">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10 flex-1 lg:min-h-8 lg:flex-none"
                    disabled={rowBusy || row.status === 'blocked'}
                    onClick={() => open(row)}
                  >
                    {rowBusy && !confirm && <Loader2 className="animate-spin" />}
                    {t('openCrm')}
                  </Button>
                  {canManage && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            className="min-h-10 min-w-10 lg:min-h-8 lg:min-w-8"
                            aria-label={t('moreFor', { name: row.name })}
                          />
                        }
                      >
                        <Ellipsis />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-48">
                        <DropdownMenuItem onClick={() => setSetup(row)}>
                          <SlidersHorizontal />
                          {t('setup.menu')}
                        </DropdownMenuItem>
                        {!row.isProtected && (
                          <>
                            <DropdownMenuItem
                              onClick={() => {
                                if (mayReplaceLogin()) setConfirm({ kind: 'reset', row });
                              }}
                            >
                              <KeyRound />
                              {t('resetPassword')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => setConfirm({ kind: row.status === 'blocked' ? 'unblock' : 'block', row })}
                            >
                              <Ban />
                              {t(row.status === 'blocked' ? 'unblock' : 'block')}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {setup && <ClientFeatures row={setup} onClose={() => setSetup(null)} />}

      <AlertDialog
        open={!!confirm}
        onOpenChange={(next) => {
          if (!next && !busy) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(`${confirm.kind}ConfirmTitle`, { name: confirm.row.name })}</AlertDialogTitle>
                <AlertDialogDescription>{t(`${confirm.kind}ConfirmBody`)}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={!!busy}>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  variant={confirm.kind === 'block' ? 'destructive' : 'default'}
                  onClick={runConfirm}
                  disabled={!!busy}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {t(confirm.kind === 'reset' ? 'resetPassword' : confirm.kind)}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="text-sm tabular-nums">
      <span className="block text-xs text-muted-foreground lg:hidden">{label}</span>
      {value}
    </div>
  );
}
