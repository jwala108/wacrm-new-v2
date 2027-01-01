'use client';

import { useState } from 'react';
import { Ban, Check, Crown, Loader2, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { HiddenFor } from '@/components/features/hidden-for';
import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useAuth } from '@/hooks/use-auth';
import type { Permission } from '@/lib/auth/permissions';
import type { PresenceStatus } from '@/lib/presence';
import { cn } from '@/lib/utils';

import { MemberFeatures } from './member-features';
import { MemberStats } from './member-stats';
import { PermissionSwitches } from './permission-switches';
import { firstName, nameOf, send, type MemberRole, type MemberReport, type TeamMember } from './types';

export type MemberAction = 'block' | 'viewer' | 'login' | 'ownership';

export function MemberDrawer({
  member,
  report,
  presence,
  onClose,
  onAction,
  onChanged,
}: {
  member: TeamMember;
  report: MemberReport[];
  presence: PresenceStatus;
  onClose: () => void;
  onAction: (action: MemberAction) => void;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Team.member');
  const tRoles = useTranslations('Settings.roles');
  const { user, isOwner, view } = useAuth();
  const [busy, setBusy] = useState(false);
  // What was just switched, until the list is loaded again.
  const [pending, setPending] = useState<Partial<Record<Permission, boolean>>>({});

  const [blocked, setBlocked] = useState<string[] | null>(null);

  const name = nameOf(member);
  const first = firstName(name);
  const me = member.user_id === user?.id;
  // Same rule as managed_member() in migration 093.
  const mayManage = !me && member.role !== 'owner' && (member.role !== 'admin' || isOwner);
  const roles: MemberRole[] = isOwner ? ['admin', 'agent', 'viewer'] : ['agent', 'viewer'];
  const mine = report.find((r) => r.user_id === member.user_id);

  async function change(run: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await run();
      toast.success(done);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setPending({});
      setBlocked(null);
      setBusy(false);
    }
  }
  const url = `/api/account/members/${member.user_id}`;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto p-5 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <div className="flex items-center gap-3 pr-10">
          <MemberAvatar
            name={name}
            url={member.avatar_url}
            presence={member.blocked_at ? undefined : presence}
            className="size-12"
          />
          <div className="min-w-0">
            <SheetTitle className="truncate text-lg font-semibold">{name}</SheetTitle>
            <p className="text-sm break-all text-muted-foreground">
              {member.blocked_at ? t('blockedSub') : member.email}
            </p>
          </div>
        </div>

        <MemberStats member={member} />
        {mine && member.role !== 'viewer' && <ReportCard mine={mine} team={report} />}

        {member.role === 'owner' ? (
          <>
            <p className="text-sm text-muted-foreground">{t('ownerNote')}</p>
            {me && (
              <Button variant="outline" className="h-11" onClick={() => onAction('ownership')}>
                <Crown className="size-4" />
                {t('giveOwnership')}
              </Button>
            )}
          </>
        ) : !mayManage ? (
          <p className="text-sm text-muted-foreground">{t(me ? 'self' : 'ownerOnly')}</p>
        ) : (
          <>
            <Segments
              label={t('role')}
              value={member.role as MemberRole}
              disabled={busy}
              options={roles.map((value) => ({ value, label: tRoles(value) }))}
              onPick={(role) =>
                role === 'viewer'
                  ? onAction('viewer')
                  : void change(() => send('PATCH', url, { role }), t('roleDone', { name: first, role: tRoles(role) }))
              }
            />
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t('can', { name: first })}</h3>
              <PermissionSwitches
                role={member.role}
                permissions={{ ...member.permissions, ...pending }}
                disabled={busy}
                onChange={(key, on) => {
                  setPending({ [key]: on });
                  void change(() => send('PATCH', url, { permissions: { [key]: on } }), t('saved'));
                }}
              />
            </div>
            <section>
              <h3 className="mb-1 text-sm font-semibold text-foreground">{t('uses', { name: first })}</h3>
              <p className="mb-2 text-xs text-muted-foreground">{t('usesNote', { name: first })}</p>
              <MemberFeatures
                blocked={blocked ?? member.blocked_features ?? []}
                disabled={busy}
                onChange={(next) => {
                  setBlocked(next);
                  void change(() => send('PATCH', url, { blocked: next }), t('saved'));
                }}
              />
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t('sees', { name: first })}</h3>
              <HiddenFor scope={member.user_id} start={view?.hidden[member.role] ?? []} />
            </section>
            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              <Button
                variant="outline"
                className="h-11 flex-1 basis-40"
                disabled={busy}
                onClick={() => onAction('login')}
              >
                <Lock className="size-4" />
                {t('login')}
              </Button>
              {member.blocked_at ? (
                <Button
                  variant="outline"
                  className="h-11 flex-1 basis-40"
                  disabled={busy}
                  onClick={() => void change(() => send('DELETE', `${url}/block`), t('unblocked', { name: first }))}
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                  {t('unblock')}
                </Button>
              ) : (
                <Button
                  variant="destructive"
                  className="h-11 flex-1 basis-40"
                  disabled={busy}
                  onClick={() => onAction('block')}
                >
                  <Ban className="size-4" />
                  {t('block')}
                </Button>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function ReportCard({ mine, team }: { mine: MemberReport; team: MemberReport[] }) {
  const t = useTranslations('Team.report');
  const average = (key: 'late' | 'calls' | 'won') =>
    Math.round(team.reduce((sum, r) => sum + r[key], 0) / Math.max(1, team.length));
  const replies = team.flatMap((r) => (r.reply === null ? [] : [r.reply]));
  const teamReply = replies.length > 0 ? replies.reduce((a, b) => a + b, 0) / replies.length : null;
  const time = (minutes: number | null) =>
    minutes === null
      ? '–'
      : minutes < 60
        ? t('min', { count: Math.max(1, Math.round(minutes)) })
        : t('hours', { count: Math.round(minutes / 6) / 10 });
  const cells = [
    {
      key: 'reply' as const,
      value: time(mine.reply),
      team: time(teamReply),
      // Clearly slower than the team, and slow by itself.
      bad: mine.reply !== null && teamReply !== null && mine.reply > 5 && mine.reply > teamReply * 1.5,
    },
    { key: 'late' as const, value: mine.late, team: average('late'), bad: mine.late > 2 && mine.late > average('late') * 1.5 },
    { key: 'calls' as const, value: mine.calls, team: average('calls'), bad: false },
    { key: 'won' as const, value: mine.won, team: average('won'), bad: false },
  ];
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-foreground">{t('title')}</h3>
      <dl className="grid grid-cols-4 rounded-xl border border-border">
        {cells.map((c) => (
          <div key={c.key} className="flex min-w-0 flex-col-reverse justify-end px-2.5 py-2">
            <dt className="text-xs text-foreground">
              {t(c.key)}
              <span className="block text-muted-foreground">{t('team', { value: String(c.team) })}</span>
            </dt>
            <dd className={cn('text-base font-semibold whitespace-nowrap tabular-nums', c.bad ? 'text-destructive' : 'text-foreground')}>
              {c.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        {t('passed', { passed: mine.passed, received: mine.received })}
      </p>
    </section>
  );
}
