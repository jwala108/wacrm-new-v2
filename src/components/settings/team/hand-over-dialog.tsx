'use client';

import { useState } from 'react';
import { KeyRound, Loader2, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Choice } from '@/components/leads/choice';
import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';

import { MemberStats } from './member-stats';
import { firstName, nameOf, send, type TeamMember } from './types';

/**
 * Blocks a member, or makes them a viewer: either way someone else may
 * have to take over their leads.
 */
export function HandOverDialog({
  member,
  members,
  act,
  onClose,
  onDone,
}: {
  member: TeamMember;
  members: TeamMember[];
  act: 'block' | 'viewer';
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('Team.handOver');
  const tCount = useTranslations('Team.transfer');
  const first = firstName(nameOf(member));
  const has = (member.leads ?? 0) + (member.chats ?? 0) + (member.tasks ?? 0) > 0;
  const [to, setTo] = useState<string>('share');
  const [keysOff, setKeysOff] = useState(true);
  const [busy, setBusy] = useState(false);

  const helpers = members.filter((m) => m.user_id !== member.user_id && m.role !== 'viewer' && !m.blocked_at);
  // As hand_over_member() does it: the owner only when there is nobody else.
  const others = helpers.filter((m) => m.role !== 'owner');
  const pool = others.length > 0 ? others : helpers;
  const each = Math.ceil((member.leads ?? 0) / Math.max(1, pool.length));

  async function run() {
    setBusy(true);
    const person = to === 'share' || to === 'keep' ? undefined : to;
    try {
      if (act === 'block') {
        await send('POST', `/api/account/members/${member.user_id}/block`, {
          keep: !has || to === 'keep',
          to: person ?? null,
          keysOff,
        });
      } else {
        await send('PATCH', `/api/account/members/${member.user_id}`, { role: 'viewer', to: person });
      }
      toast.success(t(act === 'block' ? 'blocked' : 'isViewer', { name: first }));
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(act === 'block' ? 'titleBlock' : 'titleViewer', { name: nameOf(member) })}</DialogTitle>
        </DialogHeader>
        {has && (
          <>
            <MemberStats member={member} />
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">{t('who')}</h3>
              <div role="radiogroup" aria-label={t('who')} className="space-y-2">
                <Choice
                  on={to === 'share'}
                  onPick={() => setTo('share')}
                  title={t('share')}
                  text={pool.map((m) => firstName(nameOf(m))).join(', ')}
                  extra={pool.length > 1 && each > 0 ? t('each', { count: each }) : undefined}
                  icon={
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                      <UsersRound className="size-4" />
                    </span>
                  }
                />
                {act === 'block' && (
                  <Choice
                    on={to === 'keep'}
                    onPick={() => setTo('keep')}
                    title={t('keep', { name: first })}
                    text={t('keepText')}
                    icon={<MemberAvatar name={nameOf(member)} url={member.avatar_url} />}
                  />
                )}
                {helpers.map((m) => (
                  <Choice
                    key={m.user_id}
                    on={to === m.user_id}
                    onPick={() => setTo(m.user_id)}
                    title={nameOf(m)}
                    text={tCount('load', { count: m.leads ?? 0 })}
                    icon={<MemberAvatar name={nameOf(m)} url={m.avatar_url} />}
                  />
                ))}
              </div>
            </div>
          </>
        )}
        {act === 'block' && (member.keys ?? 0) > 0 && (
          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-amber-500/10 px-3 text-sm text-foreground">
            <KeyRound className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <span className="flex-1">{t('keys', { count: member.keys ?? 0 })}</span>
            <Switch checked={keysOff} onCheckedChange={setKeysOff} aria-label={t('keys', { count: member.keys ?? 0 })} />
          </label>
        )}
        {act === 'block' && <p className="text-sm text-muted-foreground">{t('note')}</p>}
        <Button
          variant={act === 'block' ? 'destructive' : 'default'}
          className="h-11 w-full"
          disabled={busy}
          onClick={() => void run()}
        >
          {busy && <Loader2 className="size-4 animate-spin" />}
          {act === 'viewer'
            ? t(has ? 'goViewer' : 'goViewerOnly')
            : t(has && to !== 'keep' ? 'goMoveBlock' : 'goBlock', { name: first })}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
