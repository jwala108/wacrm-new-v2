'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import type { LoginDetails } from './login-message-card';

/** Name + email → POST → onCreated(login to send). For a client, or for another agency. */
export function NewLoginDialog({
  kind,
  packages = [],
  copyFrom = [],
  open,
  onOpenChange,
  onCreated,
}: {
  kind: 'client' | 'agency';
  packages?: { id: string; name: string }[];
  /** Clients whose stages, tags, automations and so on can be copied. */
  copyFrom?: { accountId: string; name: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (details: LoginDetails) => void;
}) {
  const t = useTranslations('Agency');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [packageId, setPackageId] = useState('');
  const [from, setFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName('');
    setEmail('');
    setPhone('');
    setPackageId('');
    setFrom('');
    setError(null);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(kind === 'client' ? '/api/admin/clients' : '/api/admin/agencies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, phone: phone.trim(), ...(packageId && { packageId }), ...(from && { copyFrom: from }) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : t('actionFailed'));
        return;
      }
      if (data.setupFailed) toast.error(t('setupFailed'), { duration: 12000 });
      reset();
      onOpenChange(false);
      onCreated({ email: data.email, password: data.password, loginUrl: data.loginUrl });
    } catch {
      setError(t('actionFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t(kind === 'client' ? 'newClientTitle' : 'newAgencyTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t(kind === 'client' ? 'newClientDesc' : 'newAgencyDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="new-client-name">{t('nameLabel')}</Label>
            <Input
              id="new-client-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('namePlaceholder')}
              maxLength={80}
              required
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-client-email">{t('emailLabel')}</Label>
            <Input
              id="new-client-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
              maxLength={254}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-client-phone">{t('phoneLabel')}</Label>
            <Input id="new-client-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" maxLength={24} />
          </div>
          {packages.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="new-client-package">{t('packageLabel')}</Label>
              <Pick id="new-client-package" className="h-10 w-full" value={packageId} onChange={(e) => setPackageId(e.target.value)}>
                <option value="">{t('packageNone')}</option>
                {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Pick>
            </div>
          )}
          {copyFrom.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="new-client-from">{t('copyLabel')}</Label>
              <Pick id="new-client-from" className="h-10 w-full" value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">{t('copyNone')}</option>
                {copyFrom.map((c) => <option key={c.accountId} value={c.accountId}>{c.name}</option>)}
              </Pick>
              {from && <p className="text-xs text-muted-foreground">{t('copyNote')}</p>}
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
              disabled={saving}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={saving || !name.trim() || !email.trim()}>
              {saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('creating')}
                </>
              ) : (
                t(kind === 'client' ? 'create' : 'createAgency')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
