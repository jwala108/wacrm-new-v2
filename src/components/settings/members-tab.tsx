'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useShows } from '@/hooks/use-view';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import { usePresence } from '@/hooks/use-presence';
import { createClient } from '@/lib/supabase/client';

import { InviteMemberDialog, type InviteDraft } from './invite-member-dialog';
import { LeaveAccountCard } from './leave-account-card';
import { SettingsPanelHead } from './settings-panel-head';
import { ActivityLog } from './team/activity-log';
import { HandOverDialog } from './team/hand-over-dialog';
import { LeadSharing } from './team/lead-sharing';
import { MemberDrawer, type MemberAction } from './team/member-drawer';
import { FreeLeads, InviteList, MemberTable } from './team/member-list';
import { OwnershipDialog } from './team/ownership-dialog';
import { ResetPasswordDialog } from './team/reset-password-dialog';
import { send, type Invitation, type MemberReport, type TeamMember } from './team/types';

type Tab = 'members' | 'sharing' | 'activity';

/**
 * Settings → Team members. Admins manage people, the lead sharing rules
 * and see the log; everyone else sees who is in the team. The database
 * checks every change again (migration 093).
 */
export function MembersTab() {
  const t = useTranslations('Team');
  const { canManageMembers, isOwner, refreshProfile } = useAuth();
  const { getPresence } = usePresence();
  const shows = useShows();
  const [tab, setTab] = useState<Tab>('members');
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [report, setReport] = useState<MemberReport[]>([]);
  const [free, setFree] = useState(0);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [action, setAction] = useState<MemberAction | null>(null);
  const [inviting, setInviting] = useState<true | (InviteDraft & { url: string }) | null>(null);

  const load = useCallback(async () => {
    const db = createClient();
    try {
      const [overview, reports, invited] = await Promise.all([
        db.rpc('team_overview'),
        canManageMembers ? db.rpc('team_report') : null,
        canManageMembers ? send<{ invitations: Invitation[] }>('GET', '/api/account/invitations') : null,
      ]);
      if (overview.error) throw overview.error;
      if (reports?.error) throw reports.error;
      const data = overview.data as { free: number | null; members: TeamMember[] };
      setMembers(data.members);
      setFree(data.free ?? 0);
      setReport((reports?.data as MemberReport[] | undefined) ?? []);
      setInvites(invited?.invitations ?? []);
      setFailed(false);
    } catch (err) {
      console.error('[MembersTab] load error:', err);
      setFailed(true);
    }
  }, [canManageMembers]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(job: () => Promise<void>) {
    setBusy(true);
    try {
      await job();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  }
  const shareFree = () =>
    run(async () => {
      const { data, error } = await createClient().rpc('share_free_leads');
      if (error) throw new Error(t('failed'));
      toast.success(t('free.done', { count: data as number }));
    });
  const renew = (invite: Invitation) =>
    run(async () => {
      const draft = { email: invite.email ?? '', role: invite.role, permissions: invite.permissions };
      const { url } = await send<{ url: string }>('POST', '/api/account/invitations', draft);
      setInviting({ ...draft, url });
    });
  const cancel = (invite: Invitation) =>
    run(async () => {
      await send('DELETE', `/api/account/invitations/${invite.id}`);
      toast.success(t('invited.cancelled'));
    });

  if (!members) {
    return failed ? (
      <div className="space-y-3 py-12 text-center">
        <p role="alert" className="text-sm text-muted-foreground">{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void load()}>{t('retry')}</Button>
      </div>
    ) : (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }
  const member = members.find((m) => m.user_id === openId);
  const closeAction = () => setAction(null);
  const handedOver = () => {
    setOpenId(null);
    void load();
  };

  return (
    <section className="animate-in fade-in-50 space-y-4 duration-200">
      <SettingsPanelHead
        title={t('title')}
        action={
          canManageMembers && tab === 'members' ? (
            <Button className="h-11" onClick={() => setInviting(true)}>
              <Plus className="size-4" />
              {t('inviteButton')}
            </Button>
          ) : undefined
        }
      />
      {canManageMembers && (
        <Segments
          label={t('title')}
          value={tab}
          className="max-w-md"
          options={(['members', 'sharing', 'activity'] as const).filter((v) => v !== 'sharing' || shows('settings.sharing')).map((value) => ({ value, label: t(`tabs.${value}`) }))}
          onPick={setTab}
        />
      )}

      {tab === 'sharing' ? (
        <LeadSharing members={members} />
      ) : tab === 'activity' ? (
        <ActivityLog />
      ) : (
        <>
          {free > 0 && <FreeLeads count={free} busy={busy} onShare={() => void shareFree()} />}
          <MemberTable members={members} onOpen={canManageMembers ? setOpenId : undefined} />
          {invites.length > 0 && (
            <InviteList
              invites={invites}
              busy={busy}
              canManage={(i) => isOwner || i.role !== 'admin'}
              onRenew={(i) => void renew(i)}
              onCancel={(i) => void cancel(i)}
            />
          )}
          <LeaveAccountCard memberCount={members.length} />
        </>
      )}

      {inviting && (
        <InviteMemberDialog
          renew={inviting === true ? undefined : inviting}
          onClose={() => setInviting(null)}
          onCreated={() => void load()}
        />
      )}
      {member && !action && (
        <MemberDrawer
          key={member.user_id}
          member={member}
          report={report}
          presence={getPresence(member.user_id)}
          onClose={() => setOpenId(null)}
          onAction={setAction}
          onChanged={load}
        />
      )}
      {member && (action === 'block' || action === 'viewer') && (
        <HandOverDialog member={member} members={members} act={action} onClose={closeAction} onDone={handedOver} />
      )}
      {member && action === 'password' && <ResetPasswordDialog member={member} onClose={closeAction} />}
      {action === 'ownership' && (
        <OwnershipDialog
          members={members}
          onClose={closeAction}
          onDone={() => {
            // Their own role changed too.
            void refreshProfile();
            void load();
          }}
        />
      )}
    </section>
  );
}
