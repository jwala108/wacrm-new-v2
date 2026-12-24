'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Choice } from '@/components/leads/choice';
import { MemberAvatar } from '@/components/leads/member-avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { firstName, nameOf, send, type TeamMember } from './types';

export function OwnershipDialog({
  members,
  onClose,
  onDone,
}: {
  members: TeamMember[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('Team.ownership');
  const tRoles = useTranslations('Settings.roles');
  const heirs = members.filter((m) => m.role !== 'owner' && m.role !== 'viewer' && !m.blocked_at);
  const [to, setTo] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const heir = heirs.find((m) => m.user_id === to);

  async function give(event: React.FormEvent) {
    event.preventDefault();
    if (!heir) return;
    setBusy(true);
    try {
      await send('POST', '/api/account/transfer-ownership', { newOwnerUserId: heir.user_id, password });
      toast.success(t('done', { name: firstName(nameOf(heir)) }));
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
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={give} className="space-y-4">
          <div role="radiogroup" aria-label={t('title')} className="space-y-2">
            {heirs.map((m) => (
              <Choice
                key={m.user_id}
                on={to === m.user_id}
                onPick={() => setTo(m.user_id)}
                title={nameOf(m)}
                text={tRoles(m.role)}
                icon={<MemberAvatar name={nameOf(m)} url={m.avatar_url} />}
              />
            ))}
            {heirs.length === 0 && <p className="text-sm text-muted-foreground">{t('nobody')}</p>}
          </div>
          <p className="text-sm text-muted-foreground">{t('note')}</p>
          <label className="block text-sm font-semibold text-foreground">
            {t('password')}
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 h-11 font-normal"
            />
          </label>
          <Button type="submit" className="h-11 w-full" disabled={busy || !heir}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t('go')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
