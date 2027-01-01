'use client';

import { useState } from 'react';
import { Ban, Ellipsis, KeyRound, Loader2, Phone, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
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
import { stateOf } from '@/lib/admin/client-health';
import type { AdminClientRow } from '@/lib/admin/clients';
import { openClient } from '@/lib/admin/visit';
import { cn } from '@/lib/utils';

import { AccountList, AccountRow, RANK } from './account-row';
import { useApplyPackage } from './apply-package';
import { ClientFeatures } from './client-features';
import { LoginDialog } from './login-dialog';
import { PhoneDialog } from './phone-dialog';
import { postJson } from './post-json';

/** What stands over the list: changing a login, the features, the mobile, or asking before a block. */
type Act = { kind: 'login' | 'features' | 'phone' | 'block'; row: AdminClientRow };

export function ClientsTable({
  clients,
  canManage,
  canOpen = true,
  packages = [],
  packageOf = {},
  onChanged,
}: {
  clients: AdminClientRow[];
  /** Owner and admins; staff only open clients. */
  canManage: boolean;
  /** False for the platform's owner among the clients of another agency. */
  canOpen?: boolean;
  packages?: { id: string; name: string }[];
  /** Account to package. */
  packageOf?: Record<string, string>;
  /** Reload the list after a change. */
  onChanged: () => void;
}) {
  const t = useTranslations('Agency');
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const give = useApplyPackage(() => {
    setPicked([]);
    onChanged();
  });
  // A search may hide some that are ticked; only what is on screen counts.
  const chosen = clients.filter((c) => picked.includes(c.accountId)).map((c) => c.accountId);
  const canPick = canManage && packages.length > 0;
  const close = () => setAct(null);

  const block = async ({ accountId, name, blocked }: AdminClientRow) => {
    setBusy(accountId);
    const { ok, data } = await postJson(`/api/admin/clients/${accountId}/block`, { blocked: !blocked }).catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(null);
    if (!ok) toast.error(data.error ?? t('actionFailed'));
    else {
      toast.success(t(blocked ? 'unblockedToast' : 'blockedToast', { name }));
      close();
    }
    onChanged();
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
      <AccountList>
        {[...clients].sort((a, b) => RANK[stateOf(a.problems)] - RANK[stateOf(b.problems)]).map((row) => (
          <AccountRow
            key={row.accountId}
            row={row}
            canOpen={canOpen && !row.isYou && !row.blocked}
            before={canPick && (
              <Checkbox
                className={cn(row.isYou && 'invisible')}
                disabled={row.isYou}
                aria-label={t('packages.select', { name: row.name })}
                checked={picked.includes(row.accountId)}
                onCheckedChange={(on) => setPicked((now) => (on ? [...now, row.accountId] : now.filter((id) => id !== row.accountId)))}
              />
            )}
            tags={
              <>
                {packageOf[row.accountId] && <Pill>{packages.find((p) => p.id === packageOf[row.accountId])?.name}</Pill>}
                {row.isYou && <span className="shrink-0 text-xs text-muted-foreground">{t('you')}</span>}
              </>
            }
            figures={t('figures', { leads: row.newLeads, waiting: row.waiting })}
            actions={!row.isYou && (
              <>
                {canOpen && (
                  <Button type="button" variant="outline" className="min-h-10 flex-1 lg:min-h-8 lg:flex-none" disabled={busy === row.accountId || row.blocked} onClick={() => open(row)}>
                    {busy === row.accountId && !act && <Loader2 className="animate-spin" />}
                    {t('openCrm')}
                  </Button>
                )}
                {canManage && (
                  <>
                    {!row.isProtected && (
                      <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" onClick={() => setAct({ kind: 'login', row })}>
                        <KeyRound /> {t('login')}
                      </Button>
                    )}
                    <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" aria-label={t('setup.menu')} title={t('setup.menu')} onClick={() => setAct({ kind: 'features', row })}>
                      <SlidersHorizontal />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button type="button" variant="ghost" className="min-h-10 min-w-10 lg:min-h-8 lg:min-w-8" aria-label={t('moreFor', { name: row.name })} />}>
                        <Ellipsis />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-48">
                        <DropdownMenuItem onClick={() => setAct({ kind: 'phone', row })}>
                          <Phone />
                          {t('phoneLabel')}
                        </DropdownMenuItem>
                        {!row.isProtected && (
                          <DropdownMenuItem onClick={() => setAct({ kind: 'block', row })}>
                            <Ban />
                            {t(row.blocked ? 'unblock' : 'block')}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              </>
            )}
          />
        ))}
      </AccountList>

      {act?.kind === 'features' && <ClientFeatures row={act.row} canOpen={canOpen} onClose={close} />}
      {act?.kind === 'login' && <LoginDialog url={`/api/admin/clients/${act.row.accountId}/login`} name={act.row.name} onClose={close} onChanged={onChanged} />}
      {act?.kind === 'phone' && <PhoneDialog accountId={act.row.accountId} name={act.row.name} phone={act.row.phone} onClose={close} onSaved={onChanged} />}

      <AlertDialog open={act?.kind === 'block'} onOpenChange={(next) => !next && !busy && close()}>
        <AlertDialogContent>
          {act?.kind === 'block' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(act.row.blocked ? 'unblockConfirmTitle' : 'blockConfirmTitle', { name: act.row.name })}</AlertDialogTitle>
                <AlertDialogDescription>{t(act.row.blocked ? 'unblockConfirmBody' : 'blockConfirmBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={!!busy}>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction variant={act.row.blocked ? 'default' : 'destructive'} onClick={() => void block(act.row)} disabled={!!busy}>
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {t(act.row.blocked ? 'unblock' : 'block')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
