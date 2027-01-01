'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import type { LoginDetails } from '@/components/agency/login-message-card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import { buildLoginMessage } from '@/lib/admin/login-message';
import type { Permissions } from '@/lib/auth/permissions';

import { PermissionSwitches } from './team/permission-switches';
import { ShareOnce } from './team/share-link';
import { send, type MemberRole } from './team/types';

/** A ready login for a new person in the team, shown once. They cannot change it themselves. */
export function AddMemberDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const t = useTranslations('Team.add');
  const tLogin = useTranslations('Login');
  const tRoles = useTranslations('Settings.roles');
  const { isOwner } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('agent');
  const [permissions, setPermissions] = useState<Permissions>({});
  const [made, setMade] = useState<LoginDetails | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      setMade(await send<LoginDetails>('POST', '/api/account/members', { name, email, role, permissions }));
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  }

  // Admins are the owner's to add.
  const roles: MemberRole[] = isOwner ? ['admin', 'agent', 'viewer'] : ['agent', 'viewer'];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(made ? 'ready' : 'title', { name })}</DialogTitle>
          {!made && <DialogDescription>{t('text')}</DialogDescription>}
        </DialogHeader>
        {made ? (
          <div className="space-y-4">
            <dl className="space-y-3 rounded-xl border border-primary/40 p-4">
              <div>
                <dt className="text-xs text-muted-foreground">{tLogin('email')}</dt>
                <dd className="break-all">{made.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{tLogin('password')}</dt>
                <dd data-testid="new-password" className="font-mono text-xl font-semibold tracking-wide break-all">{made.password}</dd>
              </div>
            </dl>
            <p className="text-sm text-amber-700 dark:text-amber-300">{tLogin('once')}</p>
            <ShareOnce copy={buildLoginMessage(made)} message={buildLoginMessage(made)} />
          </div>
        ) : (
          <form onSubmit={create} className="space-y-4">
            <label className="block text-sm font-semibold text-foreground">
              {t('name')}
              <Input required autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="mt-1.5 h-11 font-normal" />
            </label>
            <label className="block text-sm font-semibold text-foreground">
              {tLogin('email')}
              <Input
                type="email" required value={email} maxLength={254} placeholder={t('emailPlaceholder')}
                onChange={(e) => setEmail(e.target.value)} className="mt-1.5 h-11 font-normal"
              />
            </label>
            <Segments
              label={t('role')}
              value={role}
              options={roles.map((value) => ({ value, label: tRoles(value) }))}
              onPick={(next) => {
                setRole(next);
                setPermissions({});
              }}
            />
            <PermissionSwitches role={role} permissions={permissions} onChange={(key, on) => setPermissions({ ...permissions, [key]: on })} />
            <Button type="submit" disabled={busy} className="h-11 w-full">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('create')}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
