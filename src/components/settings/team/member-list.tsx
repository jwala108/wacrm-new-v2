'use client';

import { useState } from 'react';
import { Check, Loader2, Mail, Minus, UsersRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { usePresence } from '@/hooks/use-presence';
import { memberAllows, type Permission } from '@/lib/auth/permissions';
import type { AccountRole } from '@/lib/auth/roles';
import { presenceLabel } from '@/lib/presence';
import { cn } from '@/lib/utils';

import { nameOf, type Invitation, type TeamMember } from './types';

const DAY = 24 * 60 * 60 * 1000;
const SHOWN: Permission[] = ['see_all', 'campaigns', 'automations', 'export'];
const ROLE_CLASS: Record<AccountRole, string> = {
  owner: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  admin: 'bg-primary/15 text-primary',
  agent: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  viewer: 'bg-muted text-muted-foreground',
};

export function RolePill({ role }: { role: AccountRole }) {
  const t = useTranslations('Settings.roles');
  return (
    <span className={cn('inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', ROLE_CLASS[role])}>
      {t(role)}
    </span>
  );
}

/** Everyone in the account. With `onOpen` a row opens the member. */
export function MemberTable({
  members,
  onOpen,
}: {
  members: TeamMember[];
  onOpen?: (id: string) => void;
}) {
  const t = useTranslations('Team.table');
  const { user } = useAuth();
  const { getPresence, getRow, now } = usePresence();
  const most = Math.max(1, ...members.map((m) => m.leads ?? 0));
  const wide = 'hidden md:table-cell';

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <table className="w-full table-fixed text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 text-left font-medium">{t('member')}</th>
            <th scope="col" className="w-24 px-2 text-center font-medium">{t('role')}</th>
            {onOpen && <th scope="col" className={cn(wide, 'w-[17%] px-2 text-left font-medium')}>{t('leads')}</th>}
            {SHOWN.map((key) => (
              <th key={key} scope="col" className={cn(wide, 'w-[11%] px-1 text-center font-medium')}>{t(key)}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {members.map((m) => {
            const name = nameOf(m) || t('unnamed');
            const me = m.user_id === user?.id;
            const who = (
              <>
                <MemberAvatar
                  name={name}
                  url={m.avatar_url}
                  presence={m.blocked_at ? undefined : getPresence(m.user_id)}
                />
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-foreground">
                    {me ? t('you', { name }) : name}
                  </span>
                  <span className={cn('block truncate text-xs', m.blocked_at ? 'text-destructive' : 'text-muted-foreground')}>
                    {m.blocked_at
                      ? t('blocked')
                      : presenceLabel(getPresence(m.user_id), getRow(m.user_id)?.last_seen_at, now)}
                  </span>
                </span>
              </>
            );
            return (
              <tr key={m.user_id} className={cn(m.blocked_at && 'bg-muted/50', onOpen && 'hover:bg-muted/40')}>
                <th scope="row" className="p-0 text-left font-normal">
                  {onOpen ? (
                    <button
                      type="button"
                      aria-label={t('open', { name })}
                      onClick={() => onOpen(m.user_id)}
                      className="flex min-h-16 w-full items-center gap-3 px-4 text-left"
                    >
                      {who}
                    </button>
                  ) : (
                    <span className="flex min-h-16 items-center gap-3 px-4">{who}</span>
                  )}
                </th>
                <td className="px-2 text-center"><RolePill role={m.role} /></td>
                {onOpen && (
                  <td className={cn(wide, 'px-2')}>
                    <span className="flex items-center gap-2.5">
                      <span className="w-8 text-right font-semibold tabular-nums text-foreground">{m.leads ?? 0}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded bg-muted">
                        <span
                          className="block h-full rounded bg-primary"
                          style={{ width: `${((m.leads ?? 0) / most) * 100}%` }}
                        />
                      </span>
                    </span>
                  </td>
                )}
                {SHOWN.map((key) => (
                  <td key={key} className={cn(wide, 'text-center')}>
                    {memberAllows(m.role, m.permissions, key) ? (
                      <span
                        role="img"
                        aria-label={t('allowed')}
                        className="inline-grid size-6 place-items-center rounded-full bg-primary/15 text-primary"
                      >
                        <Check className="size-3.5" strokeWidth={3} />
                      </span>
                    ) : (
                      <Minus role="img" aria-label={t('notAllowed')} className="inline size-4 text-muted-foreground/60" />
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Leads that no person has, with one button to share them out. */
export function FreeLeads({ count, busy, onShare }: { count: number; busy: boolean; onShare: () => void }) {
  const t = useTranslations('Team.free');
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5">
      <UsersRound className="size-5 shrink-0 text-amber-700 dark:text-amber-300" />
      <strong className="min-w-0 flex-1 basis-44 text-sm font-semibold text-foreground">
        {t('title', { count })}
      </strong>
      <Button variant="outline" className="h-11" disabled={busy} onClick={onShare}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {t('share')}
      </Button>
    </div>
  );
}

/** People who were invited and have not joined, expired links too. */
export function InviteList({
  invites,
  busy,
  canManage,
  onRenew,
  onCancel,
}: {
  invites: Invitation[];
  busy: boolean;
  canManage: (invite: Invitation) => boolean;
  onRenew: (invite: Invitation) => void;
  onCancel: (invite: Invitation) => void;
}) {
  const t = useTranslations('Team.invited');
  const [now] = useState(() => Date.now());
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">{t('title')}</h3>
      <ul className="space-y-2">
        {invites.map((i) => {
          const left = Date.parse(i.expires_at) - now;
          const old = left <= 0;
          return (
            <li
              key={i.id}
              className={cn(
                'flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-2.5',
                old ? 'border-destructive/30 bg-destructive/5' : 'border-border bg-card',
              )}
            >
              <Mail className={cn('size-5 shrink-0', old ? 'text-destructive' : 'text-muted-foreground')} />
              <span className="min-w-0 flex-1 basis-44">
                <strong className="block text-sm font-semibold break-all text-foreground">
                  {i.email ?? i.label ?? t('anyone')}
                </strong>
                <span className={cn('text-xs', old ? 'text-destructive' : 'text-muted-foreground')}>
                  {old ? t('expired') : t('days', { count: Math.ceil(left / DAY) })}
                </span>
              </span>
              <RolePill role={i.role} />
              {canManage(i) && (
                <span className="flex gap-2">
                  {i.email && (
                    <Button variant="outline" className="h-11" disabled={busy} onClick={() => onRenew(i)}>
                      {t('renew')}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-11 text-destructive"
                    aria-label={t('cancel')}
                    disabled={busy}
                    onClick={() => onCancel(i)}
                  >
                    <X className="size-4" />
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
