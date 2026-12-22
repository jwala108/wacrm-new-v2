'use client';

import { Fragment, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import {
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  X,
} from 'lucide-react';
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
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getDateLocale } from '@/i18n/date-locale';
import type { AdminClientRow } from '@/lib/admin/clients';
import type { ClientStatus } from '@/lib/admin/client-health';
import { cn } from '@/lib/utils';

import type { LoginDetails } from './login-message-card';

const STATUS_CHIP: Record<ClientStatus, { labelKey: string; className: string }> = {
  active: {
    labelKey: 'statusActive',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  },
  password_pending: {
    labelKey: 'statusPasswordPending',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  blocked: {
    labelKey: 'statusBlocked',
    className: 'border-red-500/40 bg-red-500/10 text-red-400',
  },
};

const CHIP = 'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium';

type Confirm = { kind: 'reset' | 'block' | 'unblock'; row: AdminClientRow };

async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export function ClientsTable({
  clients,
  onChanged,
  onLoginDetails,
  mayReplaceLogin,
}: {
  clients: AdminClientRow[];
  /** Reload the list after a change. */
  onChanged: () => void;
  /** A new temporary password to show once. */
  onLoginDetails: (details: LoginDetails) => void;
  /** False when the admin chose to keep the login message already on screen. */
  mayReplaceLogin: () => boolean;
}) {
  const t = useTranslations('Admin');
  const dateLocale = getDateLocale(useLocale());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openLink, setOpenLink] = useState<{ name: string; url: string } | null>(null);

  const ago = (iso: string | null) =>
    iso
      ? formatDistanceToNow(new Date(iso), { locale: dateLocale, addSuffix: true })
      : t('never');

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const base = (row: AdminClientRow) =>
    `/api/admin/clients/${encodeURIComponent(row.accountId)}`;

  const runConfirm = async () => {
    if (!confirm) return;
    const { kind, row } = confirm;
    setBusy(row.accountId);
    try {
      if (kind === 'reset') {
        const { ok, data } = await postJson(`${base(row)}/password`);
        if (!ok) {
          toast.error(typeof data?.error === 'string' ? data.error : t('actionFailed'));
          return;
        }
        onLoginDetails({ email: data.email, password: data.password, loginUrl: data.loginUrl });
      } else {
        const blocked = kind === 'block';
        const { ok, data } = await postJson(`${base(row)}/block`, { blocked });
        if (!ok) {
          toast.error(typeof data?.error === 'string' ? data.error : t('actionFailed'));
          return;
        }
        toast.success(t(blocked ? 'blockedToast' : 'unblockedToast', { name: row.name }));
      }
      setConfirm(null);
    } catch {
      toast.error(t('actionFailed'));
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const openCrm = async (row: AdminClientRow) => {
    setBusy(row.accountId);
    try {
      const { ok, data } = await postJson(`${base(row)}/open`);
      if (!ok || typeof data?.url !== 'string') {
        toast.error(typeof data?.error === 'string' ? data.error : t('actionFailed'));
        return;
      }
      setOpenLink({ name: row.name, url: data.url });
    } catch {
      toast.error(t('actionFailed'));
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async () => {
    if (!openLink) return;
    try {
      await navigator.clipboard.writeText(openLink.url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  if (clients.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>;
  }

  return (
    <>
      <div className="rounded-xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('colClient')}</TableHead>
              <TableHead>{t('colWhatsapp')}</TableHead>
              <TableHead>{t('colAi')}</TableHead>
              <TableHead>{t('colMetaEvents')}</TableHead>
              <TableHead>{t('colLastMessage')}</TableHead>
              <TableHead>{t('colLastLogin')}</TableHead>
              <TableHead>{t('colStatus')}</TableHead>
              <TableHead className="text-right">{t('colActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.map((row) => {
              const isOpen = expanded.has(row.accountId);
              const protectedRow = row.isYou || row.isPlatformAdmin;
              const status = STATUS_CHIP[row.status];
              const rowBusy = busy === row.accountId;
              return (
                <Fragment key={row.accountId}>
                  <TableRow>
                    <TableCell>
                      <div className="flex items-start gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => toggle(row.accountId)}
                          aria-expanded={isOpen}
                          aria-label={t(isOpen ? 'hideDetails' : 'showDetails')}
                        >
                          {isOpen ? <ChevronDown /> : <ChevronRight />}
                        </Button>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-foreground">{row.name}</span>
                            {row.isYou && (
                              <span className={cn(CHIP, 'border-primary/40 bg-primary/10 text-primary')}>
                                {t('you')}
                              </span>
                            )}
                            {row.isPlatformAdmin && !row.isYou && (
                              <span className={cn(CHIP, 'border-border bg-muted text-foreground')}>
                                <ShieldCheck className="mr-1 size-3" />
                                {t('platformAdmin')}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">{row.ownerEmail}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1 text-sm">
                        <span className={row.whatsappConnected ? 'text-foreground' : 'text-muted-foreground'}>
                          {t(row.whatsappConnected ? 'connected' : 'notConnected')}
                        </span>
                        {row.ownMetaApp && (
                          <span className={cn(CHIP, 'border-border bg-muted text-foreground')}>
                            {t('ownMetaApp')}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1 text-sm">
                        <span className={row.aiActive ? 'text-foreground' : 'text-muted-foreground'}>
                          {t(row.aiActive ? 'on' : 'off')}
                        </span>
                        {row.aiAutoReply && (
                          <span className={cn(CHIP, 'border-border bg-muted text-foreground')}>
                            {t('autoReply')}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {t('repliesThisMonth', { count: row.aiRepliesThisMonth })}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className={row.capiEnabled ? 'text-foreground' : 'text-muted-foreground'}>
                      {t(row.capiEnabled ? 'on' : 'off')}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {ago(row.lastInboundAt)}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {ago(row.lastLoginAt)}
                    </TableCell>
                    <TableCell>
                      <span className={cn(CHIP, status.className)}>{t(status.labelKey)}</span>
                    </TableCell>
                    <TableCell className="text-right">
                      {!protectedRow && (
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={rowBusy}
                            onClick={() => {
                              if (mayReplaceLogin()) setConfirm({ kind: 'reset', row });
                            }}
                          >
                            <KeyRound />
                            {t('resetPassword')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={rowBusy}
                            onClick={() =>
                              setConfirm({
                                kind: row.status === 'blocked' ? 'unblock' : 'block',
                                row,
                              })
                            }
                          >
                            <Ban />
                            {t(row.status === 'blocked' ? 'unblock' : 'block')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={rowBusy}
                            onClick={() => openCrm(row)}
                          >
                            {rowBusy && !confirm ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <LogIn />
                            )}
                            {t('openCrm')}
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                  {isOpen && (
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableCell colSpan={8}>
                        <div className="grid gap-4 py-2 pl-8 sm:grid-cols-2">
                          <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              {t('checklistTitle')}
                            </p>
                            <ul className="space-y-1 text-sm">
                              {(
                                [
                                  ['passwordChanged', 'checkPassword'],
                                  ['whatsapp', 'checkWhatsapp'],
                                  ['ai', 'checkAi'],
                                  ['metaEvents', 'checkMetaEvents'],
                                ] as const
                              ).map(([key, labelKey]) => {
                                const done = row.checklist[key];
                                return (
                                  <li key={key} className="flex items-center gap-2">
                                    {done ? (
                                      <Check className="size-4 text-emerald-400" />
                                    ) : (
                                      <X className="size-4 text-muted-foreground" />
                                    )}
                                    <span className={done ? 'text-foreground' : 'text-muted-foreground'}>
                                      {t(labelKey)}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                          <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              {t('lastErrorTitle')}
                            </p>
                            <p
                              className={cn(
                                'whitespace-pre-wrap break-words text-sm',
                                row.lastError ? 'text-red-400' : 'text-muted-foreground',
                              )}
                            >
                              {row.lastError ?? t('noError')}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <AlertDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t(`${confirm.kind}ConfirmTitle`, { name: confirm.row.name })}
                </AlertDialogTitle>
                <AlertDialogDescription>{t(`${confirm.kind}ConfirmBody`)}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={!!busy}>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  variant={confirm.kind === 'block' ? 'destructive' : 'default'}
                  onClick={runConfirm}
                  disabled={!!busy}
                >
                  {busy ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t('working')}
                    </>
                  ) : (
                    t(confirm.kind === 'reset' ? 'resetPassword' : confirm.kind)
                  )}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!openLink} onOpenChange={(open) => !open && setOpenLink(null)}>
        <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-lg">
          {openLink && (
            <>
              <DialogHeader>
                <DialogTitle className="text-popover-foreground">
                  {t('openTitle', { name: openLink.name })}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  {t('openDesc')}
                </DialogDescription>
              </DialogHeader>
              <p className="break-all rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs text-foreground">
                {openLink.url}
              </p>
              <p className="text-sm font-medium text-amber-400">{t('incognitoNote')}</p>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setOpenLink(null)}>
                  {t('close')}
                </Button>
                <Button type="button" variant="outline" onClick={copyLink}>
                  <Copy className="size-4" />
                  {t('copyLink')}
                </Button>
                <a
                  href={openLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants()}
                >
                  <ExternalLink className="size-4" />
                  {t('openInNewTab')}
                </a>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
