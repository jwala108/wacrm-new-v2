'use client';

import { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useBrand } from '@/components/brand/brand';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import type { Permissions } from '@/lib/auth/permissions';

import { PermissionSwitches } from './team/permission-switches';
import { ShareOnce } from './team/share-link';
import { send, type InviteRole } from './team/types';

export interface InviteDraft {
  email: string;
  role: InviteRole;
  permissions: Permissions;
}

/**
 * An invite for one email, with what the person may do. The link is shown
 * once: only its hash is kept. `renew`: an invite that is already there and
 * gets a new link; the old one stops working.
 */
export function InviteMemberDialog({
  renew,
  onClose,
  onCreated,
}: {
  renew?: InviteDraft & { url: string };
  onClose: () => void;
  onCreated: () => void;
}) {
  const t = useTranslations('Team.invite');
  const tRoles = useTranslations('Settings.roles');
  const { isOwner } = useAuth();
  const brand = useBrand();
  const [draft, setDraft] = useState<InviteDraft>(renew ?? { email: '', role: 'agent', permissions: {} });
  const [url, setUrl] = useState<string | null>(renew?.url ?? null);
  const [busy, setBusy] = useState(false);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const { url } = await send<{ url: string }>('POST', '/api/account/invitations', draft);
      setUrl(url);
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  }

  // Admins are the owner's to add.
  const roles: InviteRole[] = isOwner ? ['admin', 'agent', 'viewer'] : ['agent', 'viewer'];
  const email = draft.email.trim().toLowerCase();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        {url ? (
          <div className="space-y-4">
            <p className="flex items-start gap-3 rounded-xl bg-emerald-500/10 p-3 text-sm text-foreground">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
              <span className="min-w-0 break-words">
                {t.rich('ready', { email, b: (chunks) => <strong className="break-all">{chunks}</strong> })}
              </span>
            </p>
            <Input
              readOnly
              aria-label={t('link')}
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 bg-muted"
            />
            <p className="text-xs text-muted-foreground">{t('once')}</p>
            <ShareOnce copy={url} message={t('message', { account: brand.name, email, url })} />
          </div>
        ) : (
          <form onSubmit={create} className="space-y-4">
            <label className="block text-sm font-semibold text-foreground">
              {t('email')}
              <Input
                type="email"
                required
                autoFocus
                value={draft.email}
                maxLength={254}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                placeholder={t('emailPlaceholder')}
                className="mt-1.5 h-11 font-normal"
              />
              <span className="mt-1.5 block text-xs font-normal text-muted-foreground">{t('emailHint')}</span>
            </label>
            <Segments
              label={t('role')}
              value={draft.role}
              options={roles.map((value) => ({ value, label: tRoles(value) }))}
              onPick={(role) => setDraft({ ...draft, role, permissions: {} })}
            />
            <PermissionSwitches
              role={draft.role}
              permissions={draft.permissions}
              onChange={(key, on) =>
                setDraft({ ...draft, permissions: { ...draft.permissions, [key]: on } })
              }
            />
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
