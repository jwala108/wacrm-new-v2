'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { postJson } from './post-json';

export function PhoneDialog({ accountId, name, phone, onClose, onSaved }: {
  accountId: string; name: string; phone: string | null; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations('Agency');
  const [value, setValue] = useState(phone ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const { ok, data } = await postJson(`/api/admin/clients/${accountId}`, { phone: value.trim() }, 'PATCH').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? t('actionFailed'));
    onClose();
    onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('phoneTitle', { name })}</DialogTitle>
            <DialogDescription>{t('phoneText')}</DialogDescription>
          </DialogHeader>
          <Input type="tel" inputMode="tel" autoFocus maxLength={24} className="h-10" aria-label={t('phoneLabel')} placeholder="+91 98765 43210" value={value} onChange={(e) => setValue(e.target.value)} />
          <Button type="submit" className="h-10 w-full" disabled={busy || value.trim() === (phone ?? '')}>
            {busy && <Loader2 className="animate-spin" />}
            {t('setup.save')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
