'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { read, write } from '@/hooks/use-view';

import { OwnLoginForm } from './login-card';

const LATER = 'own-password-later';

/** After a sign-in with a password from the level above. "Later" holds until the next sign-in. */
export function OwnPasswordDialog({ loginAt }: { loginAt: string }) {
  const t = useTranslations('Settings.security');
  const [open, setOpen] = useState(() => read('localStorage', LATER) !== loginAt);
  const later = () => {
    write('localStorage', LATER, loginAt);
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && later()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('ownPasswordTitle')}</DialogTitle>
          <DialogDescription>{t('ownPasswordText')}</DialogDescription>
        </DialogHeader>
        <OwnLoginForm onDone={() => setOpen(false)}>
          <Button type="button" variant="ghost" className="h-10" onClick={later}>{t('ownPasswordLater')}</Button>
        </OwnLoginForm>
      </DialogContent>
    </Dialog>
  );
}
